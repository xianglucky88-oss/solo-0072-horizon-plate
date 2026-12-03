// 证据模型与支持判定。
//
// 取景台的证据有两类：
//   1. 地平点 horizon：全景图上的一处远处水平线位置 [u,v]（归一化等距柱状坐标）。
//   2. 竖直参照 vertical：一栋楼/杆件的两个端点，top 为人工标出的朝上端，bottom 为下端。
//
// 所有几何都在源图球面射线空间计算（约定见 sphere.toRay：x 东、y 源图上方、z 前），
// 因此经度接缝（u=0 与 u=1）两侧的同一方向天然等价。
//
// 支持规则（角度容差边界按“包含”处理）：
//   - 地平点：到求出的地平大圆 H(up)={r:r·up=0} 的角距 asin(|h·up|) <= 地平容差。
//   - 竖直参照：
//       a) 朝上方向 up 偏离两条端点视线所定平面（法向 n=cross(top,bottom)）的角度
//          asin(|up·n|) <= 竖直容差；
//       b) 两端在地平面（⊥up）上的投影夹角严格小于 90°（投影点积 > 0）；
//       c) 上端仰角 asin(top·up) 严格大于下端仰角 asin(bottom·up)。
//   - 两端视线重合或彼此相反（|cross|≈0）时该竖直参照结构无效。

import {cross, dot, norm, unit, sub, scale} from './vector.js';
import {toRay} from './sphere.js';
import {degrees, clamp} from './angle.js';

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

// 浮点边界余量（弧度）：角度恰在容差边界时计入支持。
export const BOUND_EPS = 1e-12;
// 同一标记去重的角半径（约 0.05°，覆盖重复录入与接缝边缘的浮点/亚像素差异）。
export const IDENTITY_TOL_DEG = 0.05;
// 两端视线重合/相反的 |cross| 阈值（单位向量夹角为 0 或 π 时 cross 模为 0）。
export const PAIR_DEGEN_CROSS = 1e-7;
// 地平面投影长度下限，低于此值视为投影退化、夹角无定义。
export const PROJECTION_MIN_NORM = 1e-9;
// 严格小于 90° 判定的浮点余量（弧度，约 6e-9°）：吸收 UV 往返/浮点噪声，
// 使恰在 90° 边界（或数值上等价于边界）的投影不被误判为满足。
export const PROJECTION_STRICT_EPS = 1e-10;
// 最佳集合约束近乎共线的退化角（沿用两点校平 level.js 中 0.07 量级的经验阈值）。
export const CONSTRAINT_DEGEN_ANGLE_DEG = 4;

const HASH_MOD = 0x100000000;

function fnv1a(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function rayKey(r) {
  return `${r[0].toFixed(9)},${r[1].toFixed(9)},${r[2].toFixed(9)}`;
}

export function contentCid(kind, rays) {
  return `${kind[0]}${fnv1a(kind + ':' + rays.map(rayKey).join('|'))}`;
}

export function isFiniteNumber(n) {
  return typeof n === 'number' && Number.isFinite(n);
}

// 把多种可能的坐标写法归一为 [u,v]，并校验在等距柱状归一化范围内。
export function normalizeUV(value, what = '标记') {
  if (Array.isArray(value) && value.length === 2 && value.every(isFiniteNumber)) {
    const [u, v] = value;
    if (u < 0 || u > 1 || v < 0 || v > 1)
      throw new Error(`${what}的归一化坐标需在 0..1 之间，收到 [${u}, ${v}]。`);
    return [u, v];
  }
  if (value && typeof value === 'object') {
    const u = value.u ?? value.x ?? value[0];
    const v = value.v ?? value.y ?? value[1];
    if (isFiniteNumber(u) && isFiniteNumber(v)) return normalizeUV([u, v], what);
  }
  throw new Error(`${what}需要 [u, v] 形式的全景坐标。`);
}

export const rayOf = uv => toRay(uv[0], uv[1]);

export function angleBetweenRays(a, b) {
  // atan2(|cross|, dot) 在夹角接近 0 或 π 时都稳定（acos(dot) 在 dot≈1 处有精度退化）。
  const ua = unit(a), ub = unit(b);
  return Math.atan2(norm(cross(ua, ub)), clamp(dot(ua, ub), -1, 1));
}

function pointFromEnd(end, what) {
  if (end == null) throw new Error(`竖直参照缺少${what}端点。`);
  return normalizeUV(end, what);
}

// 解析单条证据记录，兼容 UI 状态、下载记录与测试夹具的多种写法。
function parseRecord(item, index, buckets) {
  if (Array.isArray(item)) {
    buckets.horizons.push({raw: {id: `H${index + 1}`, point: item}});
    return;
  }
  if (!item || typeof item !== 'object')
    throw new Error(`第 ${index + 1} 条证据无法识别。`);

  const kind = item.kind ?? item.type;
  const isVertical = kind === 'vertical' || kind === 'v' ||
    (item.top != null && item.bottom != null) ||
    (item.p1 != null && item.p2 != null) ||
    (item.a != null && item.b != null);

  if (isVertical) {
    let top = item.top;
    let bottom = item.bottom;
    if (top == null || bottom == null) {
      const first = item.p1 ?? item.a;
      const second = item.p2 ?? item.b;
      const topFirst = item.topIndex === 1 || item.topEnd === 'second' || item.up === 'b';
      if (topFirst) { top = second; bottom = first; }
      else { top = first; bottom = second; }
    }
    buckets.verticals.push({raw: {id: item.id ?? item.uid, top, bottom}});
    return;
  }

  const point = item.point ?? item.anchor ?? item.mark ??
    (item.u != null || item.v != null ? [item.u, item.v] : item.uv);
  buckets.horizons.push({raw: {id: item.id ?? item.uid, point}});
}

export function parseEvidenceInput(input) {
  const buckets = {horizons: [], verticals: []};
  if (Array.isArray(input)) {
    input.forEach((item, i) => parseRecord(item, i, buckets));
  } else if (input && typeof input === 'object') {
    const h = input.horizons ?? input.h ?? input.points ?? [];
    const v = input.verticals ?? input.vertical ?? input.refs ?? [];
    if (Array.isArray(h)) h.forEach((item, i) => parseRecord(item, i, buckets));
    if (Array.isArray(v)) v.forEach((item, i) => parseRecord(item, i + (h?.length ?? 0), buckets));
    if (!Array.isArray(h) && !Array.isArray(v) && (input.u != null || input.point))
      parseRecord(input, 0, buckets);
  } else {
    throw new Error('证据需要是标记数组，或 {horizons, verticals} 集合。');
  }
  return buckets;
}

export function makeHorizon(raw, index) {
  const [u, v] = normalizeUV(raw.point ?? raw, '地平点');
  const ray = rayOf([u, v]);
  return {
    kind: 'horizon',
    id: raw.id ?? `H${index + 1}`,
    cid: contentCid('h', [ray]),
    u, v, ray,
  };
}

export function makeVertical(raw, index) {
  const topUV = pointFromEnd(raw.top, '朝上（上端）');
  const bottomUV = pointFromEnd(raw.bottom, '朝下（下端）');
  const topRay = rayOf(topUV);
  const bottomRay = rayOf(bottomUV);
  const axis = cross(topRay, bottomRay);
  const pairCross = norm(axis);
  const valid = pairCross >= PAIR_DEGEN_CROSS;
  const normal = pairCross > 0 ? scale(axis, 1 / pairCross) : [0, 0, 0];
  return {
    kind: 'vertical',
    id: raw.id ?? `V${index + 1}`,
    cid: contentCid('v', [topRay, bottomRay]),
    top: {u: topUV[0], v: topUV[1], ray: topRay},
    bottom: {u: bottomUV[0], v: bottomUV[1], ray: bottomRay},
    normal,
    pairCross,
    valid,
    invalidReason: valid ? null : 'coincident-or-opposite',
  };
}

function sameHorizon(a, b, eps) {
  return angleBetweenRays(a.ray, b.ray) <= eps;
}

function sameVertical(a, b, eps) {
  // 同一竖线且朝上标记一致：两端视线分别在角半径内。
  return angleBetweenRays(a.top.ray, b.top.ray) <= eps &&
    angleBetweenRays(a.bottom.ray, b.bottom.ray) <= eps;
}

// 贪心去重：保持首次出现的记录（含其 id 与录入顺序），结果与遍历次序无关的判定由 cid 保证。
function dedupe(items, same, eps) {
  const kept = [];
  for (const item of items) {
    if (!kept.some(k => same(k, item, eps))) kept.push(item);
  }
  return kept;
}

// 规范化整批证据：解析、结构校验、重复/接缝等价合并。
// 返回的 pool 是供求解器枚举的统一约束列表（按 cid 排序，保证枚举确定性）。
export function prepareEvidence(input, options = {}) {
  const identityTol = (options.identityTolDeg ?? IDENTITY_TOL_DEG) * DEG;
  const parsed = parseEvidenceInput(input);

  const horizons = dedupe(
    parsed.horizons.map((entry, i) => makeHorizon(entry.raw, i)),
    sameHorizon, identityTol,
  );
  const verticalsAll = dedupe(
    parsed.verticals.map((entry, i) => makeVertical(entry.raw, i)),
    sameVertical, identityTol,
  );
  const invalidVerticals = verticalsAll.filter(v => !v.valid)
    .map(v => ({id: v.id, cid: v.cid, reason: v.invalidReason}));
  const verticals = verticalsAll.filter(v => v.valid);

  const pool = [
    ...horizons.map(h => ({
      cid: h.cid, id: h.id, kind: 'horizon', c: h.ray, obs: h,
      tolKey: 'horizonTolDeg',
    })),
    ...verticals.map(v => ({
      cid: v.cid, id: v.id, kind: 'vertical', c: v.normal, obs: v,
      tolKey: 'verticalTolDeg',
    })),
  ].sort((a, b) => a.cid < b.cid ? -1 : a.cid > b.cid ? 1 : 0);

  return {
    horizons, verticals, invalidVerticals, pool,
    total: horizons.length + verticals.length,
    invalidCount: invalidVerticals.length,
  };
}

// 地平点到地平大圆的角距（度）。
export function horizonDeviationDeg(hRay, up) {
  return degrees(Math.asin(clamp(Math.abs(dot(unit(hRay), unit(up))), 0, 1)));
}

export function evaluateHorizon(hRay, up, tolRad) {
  const angleDeg = horizonDeviationDeg(hRay, up);
  const angle = angleDeg * DEG;
  return {angleDeg, ok: angle <= tolRad + BOUND_EPS};
}

// 竖直参照的三项支持条件 + 平面偏离角诊断。
export function evaluateVertical(v, up, tolRad) {
  const u = unit(up);
  const {top, bottom, normal} = v;
  const planeDev = Math.asin(clamp(Math.abs(dot(u, normal)), 0, 1));

  const topUp = dot(top.ray, u);
  const bottomUp = dot(bottom.ray, u);
  const topElevDeg = degrees(Math.asin(clamp(topUp, -1, 1)));
  const bottomElevDeg = degrees(Math.asin(clamp(bottomUp, -1, 1)));

  // 端点视线在地平面（⊥up）上的投影。
  const topGround = sub(top.ray, scale(u, topUp));
  const bottomGround = sub(bottom.ray, scale(u, bottomUp));
  const topNorm = norm(topGround);
  const bottomNorm = norm(bottomGround);

  let projAngleDeg = null;
  let projDot = null;
  let projOk = false;
  if (topNorm > PROJECTION_MIN_NORM && bottomNorm > PROJECTION_MIN_NORM) {
    projDot = dot(topGround, bottomGround) / (topNorm * bottomNorm);
    const projAngle = Math.acos(clamp(projDot, -1, 1));
    projAngleDeg = degrees(projAngle);
    // 严格小于 90°：夹角必须比直角小过浮点余量；恰为 90°（含往返噪声）不支持。
    projOk = projAngle < Math.PI / 2 - PROJECTION_STRICT_EPS;
  }

  const planeOk = planeDev <= tolRad + BOUND_EPS;
  // 上端仰角严格大于下端（标签方向与候选朝上方向一致）。
  const orderOk = topUp > bottomUp;

  return {
    planeAngleDeg: degrees(planeDev),
    projAngleDeg,
    topElevDeg,
    bottomElevDeg,
    planeOk,
    projOk,
    orderOk,
    ok: v.valid && planeOk && projOk && orderOk,
  };
}

// 统一评估一条池内约束在候选姿态下是否支持。
export function evaluateObservation(entry, up, policy) {
  const tolRad = policy[entry.tolKey] * DEG;
  if (entry.kind === 'horizon') {
    const r = evaluateHorizon(entry.obs.ray, up, tolRad);
    return {ok: r.ok, metrics: r, failures: r.ok ? [] : [`地平角距 ${r.angleDeg.toFixed(2)}° 超过容差 ${policy.horizonTolDeg}°`]};
  }
  const r = evaluateVertical(entry.obs, up, tolRad);
  const failures = [];
  if (!r.planeOk) failures.push(`朝上方向偏离端点平面 ${r.planeAngleDeg.toFixed(2)}° 超过容差 ${policy.verticalTolDeg}°`);
  if (!r.projOk) failures.push(`两端地平面投影夹角 ${r.projAngleDeg == null ? '退化' : r.projAngleDeg.toFixed(2) + '°'} 不小于 90°`);
  if (!r.orderOk) failures.push(`上端仰角 ${r.topElevDeg.toFixed(2)}° 不大于下端 ${r.bottomElevDeg.toFixed(2)}°（上下标记可能颠倒）`);
  return {ok: r.ok, metrics: r, failures};
}
