// 多证据校平共识求解。
//
// 输入一批地平点与带上下标记的竖直参照（见 evidence.js），在用户给定的
// 每类容差、最多舍弃条数与可靠角差下，寻找“支持条数最多”的校平姿态：
//
//   1. 枚举候选姿态：任意两条约束向量（地平点射线 / 竖直参照端点平面法向）
//      的叉积及其反向，外加全约束 PCA 轴；小批量（<=12）再穷举所有子集拟合。
//      每个种子用“按当前支持集重拟合 PCA 轴 -> 重新计分”迭代到不动点，
//      得到该种子收敛的最大一致集。整个过程只依赖证据内容，不依赖录入顺序。
//   2. 对每个不同的最佳支持集合，在其容差可行域（切平面半平面交多边形）上
//      计算可行朝上方向的最大角直径与一个满足全部容差的代表方向。
//   3. 决策：
//        - 最大支持集不唯一（存在同条数的不同集合）        -> hold: tie-sets
//        - 最佳集合的约束近乎共线（标记接近重合）          -> hold: degenerate
//        - 最佳集合没有任何竖直参照（只剩 ±U 一对方向）    -> hold: sign-ambiguous
//        - 可行朝上方向散布 > 可靠角差                     -> hold: spread-too-large
//        - 最佳姿态需舍弃的条数 > maxDiscard               -> hold: discard-cap
//      全部通过才 status:'apply'，给出一个容差内的 up 与采纳/舍弃清单。
//
// 原两点校平（levelUp）不受此门控影响，仍可单独使用。

import {cross, dot, norm, unit, add, scale} from './vector.js';
import {degrees, clamp} from './angle.js';
import {
  DEG, RAD, BOUND_EPS, CONSTRAINT_DEGEN_ANGLE_DEG,
  prepareEvidence, evaluateObservation, angleBetweenRays,
} from './evidence.js';
import {levelUp} from './level.js';

export const DEFAULT_POLICY = {
  horizonTolDeg: 1.5,   // 地平点允许偏离地平大圆的角度
  verticalTolDeg: 3.0,  // 竖直参照允许偏离端点平面的角度
  maxDiscard: 0,        // 最多允许舍弃的误标条数
  reliableAngleDeg: 5,  // 采纳要求的可行朝上方向最大互差
  identityTolDeg: 0.05, // 同一标记去重角半径
};

export function normalizePolicy(input = {}) {
  const p = input && typeof input === 'object' ? input : {};
  const angle = (key, fallback, min, max) => {
    const raw = p[key] === undefined || p[key] === null || p[key] === '' ? fallback : Number(p[key]);
    if (!Number.isFinite(raw)) throw new Error(`参数“${key}”需要是数值。`);
    if (raw < min || raw > max) throw new Error(`参数“${key}”需在 ${min}..${max} 度之间。`);
    return raw;
  };
  const discardRaw = p.maxDiscard === undefined || p.maxDiscard === null || p.maxDiscard === ''
    ? DEFAULT_POLICY.maxDiscard : Number(p.maxDiscard);
  if (!Number.isInteger(discardRaw) || discardRaw < 0 || discardRaw > 50)
    throw new Error('“最多舍弃误标条数”需是 0..50 的整数。');
  return {
    horizonTolDeg: angle('horizonTolDeg', DEFAULT_POLICY.horizonTolDeg, 0.05, 45),
    verticalTolDeg: angle('verticalTolDeg', DEFAULT_POLICY.verticalTolDeg, 0.05, 45),
    reliableAngleDeg: angle('reliableAngleDeg', DEFAULT_POLICY.reliableAngleDeg, 0.05, 180),
    identityTolDeg: angle('identityTolDeg', DEFAULT_POLICY.identityTolDeg, 0, 5),
    maxDiscard: discardRaw,
  };
}

// 3x3 对称矩阵 Jacobi 特征分解；返回 values 与 vec（vec[row][col] 为第 col 个特征向量）。
function jacobi3(matrix) {
  const a = matrix.map(row => row.slice());
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let iter = 0; iter < 120; iter++) {
    let p = 0, q = 1;
    let max = Math.abs(a[0][1]);
    if (Math.abs(a[0][2]) > max) { p = 0; q = 2; max = Math.abs(a[0][2]); }
    if (Math.abs(a[1][2]) > max) { p = 1; q = 2; }
    if (max < 1e-15) break;
    const app = a[p][p], aqq = a[q][q], apq = a[p][q];
    const phi = 0.5 * Math.atan2(2 * apq, aqq - app);
    const c = Math.cos(phi), s = Math.sin(phi);
    for (let i = 0; i < 3; i++) {
      const aip = a[i][p], aiq = a[i][q];
      a[i][p] = c * aip - s * aiq;
      a[i][q] = s * aip + c * aiq;
    }
    for (let i = 0; i < 3; i++) {
      const api = a[p][i], aqi = a[q][i];
      a[p][i] = c * api - s * aqi;
      a[q][i] = s * api + c * aqi;
    }
    for (let i = 0; i < 3; i++) {
      const vip = v[i][p], viq = v[i][q];
      v[i][p] = c * vip - s * viq;
      v[i][q] = s * vip + c * viq;
    }
  }
  return {values: [a[0][0], a[1][1], a[2][2]], vec: v};
}

// 约束向量集合的最小特征值轴（使 Σ(U·c)² 最小），并按 signHint 定向。
function fitAxis(vectors, signHint = null) {
  if (vectors.length === 0) return [0, 1, 0];
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const c of vectors) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i][j] += c[i] * c[j];
  const {values, vec} = jacobi3(m);
  let k = 0;
  for (let i = 1; i < 3; i++) if (values[i] < values[k]) k = i;
  let axis = unit([vec[0][k], vec[1][k], vec[2][k]]);
  if (signHint && dot(axis, signHint) < 0) axis = scale(axis, -1);
  return axis;
}

function tangentBasis(up) {
  const origin = Math.abs(dot(up, [0, 0, 1])) > 0.98 ? [1, 0, 0] : [0, 0, 1];
  const e1 = unit(cross(up, origin));
  const e2 = unit(cross(up, e1));
  return {e1, e2};
}

function clipHalfPlane(poly, nx, ny, b) {
  const EPS = 1e-12;
  const out = [];
  const f = p => nx * p[0] + ny * p[1] - b;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const fp = f(p), fq = f(q);
    const inP = fp <= EPS, inQ = fq <= EPS;
    if (inP && inQ) {
      out.push(q);
    } else if (inP && !inQ) {
      const t = fp / (fp - fq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    } else if (!inP && inQ) {
      const t = fp / (fp - fq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      out.push(q);
    }
  }
  return out;
}

// 计算集合 S 在 U0 附近的容差可行域：切平面内半平面交多边形、角直径与代表中心。
function feasibleRegion(entries, U0, policy) {
  const {e1, e2} = tangentBasis(U0);
  const planes = [];
  for (const e of entries) {
    const tau = policy[e.tolKey] * DEG;
    const s = Math.sin(tau);
    const c = e.c;
    const r = dot(U0, c);
    const qx = dot(c, e1), qy = dot(c, e2);
    // |r + q·d| <= s 的线性化（gnomonic 切平面，小区域精确）。
    planes.push({nx: qx, ny: qy, b: s - r});
    planes.push({nx: -qx, ny: -qy, b: s + r});
    if (e.kind === 'vertical') {
      // 上下顺序是严格方向条件：(top-ray - bottom-ray)·U > 0。
      const av = [e.obs.top.ray[0] - e.obs.bottom.ray[0],
                  e.obs.top.ray[1] - e.obs.bottom.ray[1],
                  e.obs.top.ray[2] - e.obs.bottom.ray[2]];
      const a0 = dot(av, U0);
      const ax = dot(av, e1), ay = dot(av, e2);
      planes.push({nx: -ax, ny: -ay, b: a0});
    }
  }
  const BOX = 2; // 切平面坐标 ~2 rad（约 115°）的兜底包围盒
  let poly = [[-BOX, -BOX], [BOX, -BOX], [BOX, BOX], [-BOX, BOX]];
  for (const pl of planes) {
    poly = clipHalfPlane(poly, pl.nx, pl.ny, pl.b);
    if (poly.length === 0) break;
  }

  const Uof = d => unit(add(add(U0, scale(e1, d[0])), scale(e2, d[1])));
  let diamDeg = 0;
  let farthest = null;
  for (let i = 0; i < poly.length; i++) {
    for (let j = i + 1; j < poly.length; j++) {
      const ang = degrees(angleBetweenRays(Uof(poly[i]), Uof(poly[j])));
      if (ang > diamDeg) { diamDeg = ang; farthest = [poly[i], poly[j]]; }
    }
  }
  const touchesBox = poly.some(p => Math.max(Math.abs(p[0]), Math.abs(p[1])) >= BOX - 1e-6);
  if (touchesBox || poly.length < 3) diamDeg = Infinity;

  let centerD = [0, 0];
  if (poly.length) {
    centerD = poly.reduce((acc, p) => [acc[0] + p[0] / poly.length, acc[1] + p[1] / poly.length], [0, 0]);
  }
  const centerU = Uof(centerD);
  return {poly, diamDeg, centerU, farthest, unbounded: touchesBox || poly.length < 3};
}

function scoreAll(entries, U, policy) {
  return entries.map(e => {
    const r = evaluateObservation(e, U, policy);
    return {entry: e, ...r};
  });
}

function supportSetAt(entries, U, policy) {
  const scored = scoreAll(entries, U, policy);
  return {scored, supported: scored.filter(s => s.ok).map(s => s.entry)};
}

// 从一个种子姿态迭代到支持集/拟合不动点。
function converge(seed, entries, policy) {
  let U = unit(seed);
  let lastCidKey = '';
  for (let iter = 0; iter < 16; iter++) {
    const {supported} = supportSetAt(entries, U, policy);
    const key = supported.map(e => e.cid).sort().join('|');
    if (supported.length < 2) return {U, supported, key, stable: false};
    const fit = fitAxis(supported.map(e => e.c), U);
    const moved = angleBetweenRays(fit, U);
    U = fit;
    if (moved < 1e-11) {
      const final = supportSetAt(entries, U, policy);
      return {U, supported: final.supported, key: final.supported.map(e => e.cid).sort().join('|'), stable: true};
    }
    if (key === lastCidKey && iter >= 2) {
      const final = supportSetAt(entries, U, policy);
      return {U, supported: final.supported, key: final.supported.map(e => e.cid).sort().join('|'), stable: true};
    }
    lastCidKey = key;
  }
  const final = supportSetAt(entries, U, policy);
  return {U, supported: final.supported, key: final.supported.map(e => e.cid).sort().join('|'), stable: true};
}

function geometryMinAngleDeg(entries) {
  let maxCross = 0;
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      maxCross = Math.max(maxCross, norm(cross(entries[i].c, entries[j].c)));
    }
  }
  // |cross| = sin(夹角)（夹角取 0..π）；取 arcsin 得到最“独立”的一对约束的夹角。
  return degrees(Math.asin(clamp(maxCross, 0, 1)));
}

function makeLegacyUp(prepared) {
  try {
    if (prepared.horizons.length >= 2) {
      return levelUp(prepared.horizons.slice(0, 2).map(h => [h.u, h.v]));
    }
  } catch { /* 近重合等情况下两点校平也会失败 */ }
  return null;
}

function summarizeSet(report, prepared, policy) {
  const {entries, U, region} = report;
  const cidSet = new Set(entries.map(e => e.cid));
  const scored = scoreAll(prepared.pool, U, policy);
  const memberScored = scored.filter(s => cidSet.has(s.entry.cid));
  const hasVertical = entries.some(e => e.kind === 'vertical');
  const geometryDeg = geometryMinAngleDeg(entries);
  // 展示顺序沿用录入批次中的顺序（地平点在前、竖直参照在后），与枚举顺序无关。
  const displayOrder = new Map();
  prepared.horizons.forEach((h, i) => displayOrder.set(h.cid, i));
  prepared.verticals.forEach((v, i) => displayOrder.set(v.cid, prepared.horizons.length + i));
  const orderOf = cid => displayOrder.get(cid) ?? 1e9;
  const adopted = entries.map(e => {
    const s = memberScored.find(x => x.entry.cid === e.cid);
    return {
      cid: e.cid, id: e.id, kind: e.kind,
      u: e.kind === 'horizon' ? e.obs.u : undefined,
      v: e.kind === 'horizon' ? e.obs.v : undefined,
      top: e.kind === 'vertical' ? {u: e.obs.top.u, v: e.obs.top.v} : undefined,
      bottom: e.kind === 'vertical' ? {u: e.obs.bottom.u, v: e.obs.bottom.v} : undefined,
      metrics: s ? s.metrics : null,
    };
  }).sort((a, b) => orderOf(a.cid) - orderOf(b.cid));
  const rejected = scored.filter(s => !cidSet.has(s.entry.cid))
    .map(s => ({
      cid: s.entry.cid, id: s.entry.id, kind: s.entry.kind,
      failures: s.failures,
    }))
    .sort((a, b) => orderOf(a.cid) - orderOf(b.cid));
  return {
    key: entries.map(e => e.cid).sort().join('|'),
    cids: [...cidSet].sort(),
    ids: entries.map(e => e.id),
    count: entries.length,
    up: U,
    diamDeg: Number.isFinite(region.diamDeg) ? region.diamDeg : null,
    diamInfinite: !Number.isFinite(region.diamDeg),
    centerUp: region.centerU,
    geometryMinAngleDeg: geometryDeg,
    hasVertical,
    adopted,
    rejected,
  };
}

// 主入口：solveConsensus(evidence, policy) -> 判定对象（纯数据，可直接 JSON 序列化）。
export function solveConsensus(input, policyInput = {}) {
  const policy = normalizePolicy(policyInput);
  const prepared = prepareEvidence(input, policy);
  const pool = prepared.pool;
  const legacyUp = makeLegacyUp(prepared);

  const base = {
    status: 'hold', reason: null, message: '',
    policy,
    total: prepared.total,
    validCount: pool.length,
    invalidCount: prepared.invalidCount,
    invalidVerticals: prepared.invalidVerticals.map(v => ({id: v.id, cid: v.cid, reason: v.reason})),
    legacyUp,
    adopted: [], rejected: [], competingSets: [], blockers: [],
    spreadDeg: null, geometryMinAngleDeg: null,
  };

  if (pool.length === 0) {
    return {
      ...base, reason: 'no-evidence',
      message: '还没有有效的地平点或竖直参照：请先在全景上添加标记（重合/相反的竖线不计入）。',
      needed: ['添加至少两处相互分开的地平点，或一条有效的竖直参照加一个地平点。'],
    };
  }

  // ---- 候选种子与收敛 ----
  const converged = new Map(); // support key -> converge 结果
  const consider = seed => {
    const r = converge(seed, pool, policy);
    if (r.supported.length === 0) return;
    if (!converged.has(r.key)) converged.set(r.key, r);
  };

  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      const axis = cross(pool[i].c, pool[j].c);
      if (norm(axis) > 1e-7) {
        const u = unit(axis);
        consider(u);
        consider(scale(u, -1));
      }
    }
  }
  const globalFit = fitAxis(pool.map(e => e.c), null);
  consider(globalFit);
  consider(scale(globalFit, -1));

  // 小批量穷举子集拟合，补足噪声/容差下的盆地覆盖。
  if (pool.length <= 12) {
    const n = pool.length;
    for (let mask = 0; mask < (1 << n); mask++) {
      const vecs = [];
      for (let i = 0; i < n; i++) if (mask & (1 << i)) vecs.push(pool[i].c);
      if (vecs.length < 2) continue;
      const f = fitAxis(vecs, null);
      consider(f);
      consider(scale(f, -1));
    }
  }

  // ---- 每个不同支持集：可行域 + 代表方向 + 汇总 ----
  const reports = [];
  for (const r of converged.values()) {
    const region = feasibleRegion(r.supported, r.U, policy);
    // 代表方向优先取可行域中心；若线性化导致精确判定不过，退回已验证的收敛 U。
    let Uout = r.U;
    const centerScored = supportSetAt(r.supported, region.centerU, policy);
    const centerKeeps = centerScored.supported.length === r.supported.length &&
      r.supported.every(e => centerScored.supported.some(s => s.cid === e.cid));
    if (centerKeeps) Uout = region.centerU;
    const finalRegion = feasibleRegion(r.supported, Uout === region.centerU ? Uout : r.U, policy);
    const summary = summarizeSet({entries: r.supported, U: Uout, region: finalRegion}, prepared, policy);
    reports.push(summary);
  }

  if (reports.length === 0) {
    return {
      ...base, reason: 'insufficient',
      message: '现有证据无法形成任何一致的校平姿态（约束可能全部退化）。',
      needed: ['在相互分开的位置补充地平点，或添加标明上端的竖直参照。'],
    };
  }

  const M = Math.max(...reports.map(r => r.count));
  const best = reports.filter(r => r.count === M);
  const m = pool.length;
  const discards = m - M;

  const blockers = [];
  if (discards > policy.maxDiscard) {
    blockers.push({
      code: 'discard-cap',
      message: `最佳姿态有 ${discards} 条观察不支持，超过允许舍弃上限 ${policy.maxDiscard} 条。`,
      discards, cap: policy.maxDiscard, bestCount: M,
    });
  }
  if (best.length > 1) {
    blockers.push({
      code: 'tie-sets',
      message: `存在 ${best.length} 组不同的证据集合，各自都有 ${M} 条观察支持，无法唯一选择。`,
      sets: best.map(r => ({ids: r.ids, count: r.count, up: r.up, diamDeg: r.diamDeg})),
    });
  }
  const S = best[0];
  if (M < 2) {
    blockers.push({code: 'insufficient-constraints', message: '最多只有单条观察支持任一姿态，不足以确定校平。'});
  } else {
    if (S.geometryMinAngleDeg < CONSTRAINT_DEGEN_ANGLE_DEG - 1e-9) {
      blockers.push({
        code: 'degenerate',
        message: `最佳集合中标记视线最独立的夹角仅 ${S.geometryMinAngleDeg.toFixed(2)}°（小于 ${CONSTRAINT_DEGEN_ANGLE_DEG}°），标记接近重合，倾斜方向无法确定。`,
        geometryMinAngleDeg: S.geometryMinAngleDeg,
      });
    }
    if (!S.hasVertical) {
      blockers.push({
        code: 'sign-ambiguous',
        message: '只有地平点时只能确定地平大圆，存在一对上下相反的朝上方向；需要带朝上标记的竖直参照来定向。',
      });
    }
    const spread = S.diamDeg == null ? Infinity : S.diamDeg;
    if (!(spread <= policy.reliableAngleDeg + BOUND_EPS * RAD)) {
      blockers.push({
        code: 'spread-too-large',
        message: `符合该集合容差的任意两个朝上方向最大相差 ${Number.isFinite(spread) ? spread.toFixed(2) + '°' : '超过可达范围'}，超过可靠角差 ${policy.reliableAngleDeg}°。`,
        spreadDeg: Number.isFinite(spread) ? spread : null,
        reliableAngleDeg: policy.reliableAngleDeg,
      });
    }
  }

  const candidateSets = reports
    .filter(r => r.count >= M - 1)
    .sort((a, b) => b.count - a.count || a.ids.join(',').localeCompare(b.ids.join(',')))
    .slice(0, 8)
    .map(r => ({ids: r.ids, count: r.count, up: r.up, diamDeg: r.diamDeg, hasVertical: r.hasVertical}));

  if (blockers.length === 0) {
    const adoptedIds = S.adopted.map(a => a.id).join('、');
    return {
      ...base,
      status: 'apply',
      reason: null,
      up: S.up,
      spreadDeg: S.diamDeg,
      geometryMinAngleDeg: S.geometryMinAngleDeg,
      bestCount: M,
      discardCount: discards,
      adopted: S.adopted,
      rejected: S.rejected,
      competingSets: [],
      candidateSets,
      blockers: [],
      needed: [],
      message: `最佳支持集合唯一：${M}/${m} 条观察支持（采纳 ${adoptedIds}），可行朝上方向散布 ${S.diamDeg.toFixed(2)}° ≤ 可靠角差 ${policy.reliableAngleDeg}°，给出的朝上方向已满足全部容差。`,
    };
  }

  // 保留前一次可信校平由调用方（UI/记录状态）负责；这里给出待补证据建议。
  const codes = blockers.map(b => b.code);
  const reasonOrder = ['no-evidence', 'insufficient-constraints', 'discard-cap', 'tie-sets', 'degenerate', 'sign-ambiguous', 'spread-too-large'];
  const reason = reasonOrder.find(c => codes.includes(c)) ?? blockers[0].code;
  const needed = [];
  if (codes.includes('tie-sets'))
    needed.push('增补能区分并列集合的证据：在不同方位加 1–2 个远处地平点，或补一条标明上端、方向独立的楼体竖直参照；也可删除可疑标记后重算。');
  if (codes.includes('degenerate'))
    needed.push('把地平点加到彼此相隔更远的位置（沿水平线拉开），或添加一条与现有方向不平行的竖直参照。');
  if (codes.includes('sign-ambiguous'))
    needed.push('添加至少一条两端已标出哪头朝上的竖直参照；若沿用源图上方约定，可直接使用“两点快速校平”。');
  if (codes.includes('spread-too-large'))
    needed.push('提高标记精度或增加独立证据以缩小可行朝上范围，或把“可靠角差”调到不小于实测散布。');
  if (codes.includes('discard-cap'))
    needed.push(`把“最多舍弃误标”提高到至少 ${discards}，或删除 ${discards} 条最可能误标的观察后重新校核。`);
  if (codes.includes('insufficient-constraints'))
    needed.push('再添加至少两条相互独立的标记。');

  return {
    ...base,
    status: 'hold',
    reason,
    message: blockers.map(b => b.message).join(' '),
    blockers,
    candidateUp: best[0]?.up ?? null,
    candidateSets,
    bestCount: M,
    discardCount: discards,
    adopted: S.adopted,
    rejected: S.rejected,
    competingSets: best.length > 1 ? best.map(r => ({ids: r.ids, count: r.count, up: r.up, diamDeg: r.diamDeg})) : [],
    spreadDeg: S.diamDeg,
    geometryMinAngleDeg: S.geometryMinAngleDeg,
    needed,
  };
}

// 语义化别名，便于不同调用方使用。
export const consensusLevel = solveConsensus;
export const solveLevelEvidence = solveConsensus;
