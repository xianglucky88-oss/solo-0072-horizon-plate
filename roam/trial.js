// 馆方穹顶试映采样帧验收。
// 采样帧来自馆方设备：独立时钟（相对计划时钟有公共偏移与小幅漂移）、画面宽高、
// 每帧最多出现三个有名字的画内标记（允许同帧少见一个）、允许恰好一次漏帧、禁止换序。
// 本模块只读取计划姿态做投影比对，绝不改写任何采样帧的姿态；所有判定结果另存。

import { plannedMarkerPosition } from './dome.js';
import { mod } from '../projection/angle.js';

function normErr(tolerance, size) {
  if (typeof tolerance === 'number') return tolerance;
  if (tolerance?.fraction) return tolerance.fraction;
  if (tolerance?.pixels) return tolerance.pixels / size;
  throw Error('误差容限须为归一化数或 {fraction} / {pixels}。');
}

function validFrame(f, idx) {
  if (!Number.isFinite(f.clock)) throw Error(`第 ${idx} 个采样帧缺少时钟。`);
  if (!Number.isInteger(f.width) || !Number.isInteger(f.height) || f.width <= 0 || f.height <= 0)
    throw Error(`第 ${idx} 个采样帧宽高无效。`);
  if (!Array.isArray(f.markers)) throw Error(`第 ${idx} 个采样帧缺少标记数组。`);
  for (const m of f.markers) {
    if (typeof m.name !== 'string' || !m.name) throw Error('标记必须有名字。');
    if (![m.x, m.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1))
      throw Error(`标记 ${m.name} 的屏上坐标须为 0..1。`);
  }
  if (f.markers.length > 3) throw Error('每帧最多三个画内标记。');
}

// 顺序检查：时钟严格递增；计划序号若存在也须严格递增（禁止调换次序）。
function checkOrder(samples) {
  for (let i = 1; i < samples.length; i++) {
    if (!(samples[i].clock > samples[i - 1].clock))
      return { ok: false, reason: `采样帧时钟在第 ${i - 1}→${i} 帧未严格递增，存在调换次序。` };
    const a = samples[i - 1].plannedIndex;
    const b = samples[i].plannedIndex;
    if (Number.isInteger(a) && Number.isInteger(b) && b <= a)
      return { ok: false, reason: `采样帧对应的计划序号在第 ${i - 1}→${i} 帧未递增，存在调换次序。` };
  }
  return { ok: true };
}

// 检测一段匹配中的“画内实际旋转”：
// 逐帧、仅在同一帧内，把每个观察标记相对画面中心的极角减去其计划位置极角，
// 同帧多标记取均值；不跨帧比较（正常漫游的连续滚转不算画内旋转）。
// 各帧的同帧旋转角稳定且显著超过阈值，才判为设备在画面内施加了刚性旋转。
function detectInFrameRotation(rows) {
  const angles = [];
  for (const row of rows) {
    const deltas = row.matches
      .filter((m) => m.visible)
      .map((m) => mod(
        Math.atan2(m.observed.y - 0.5, m.observed.x - 0.5)
          - Math.atan2(m.planned.y - 0.5, m.planned.x - 0.5) + Math.PI,
        2 * Math.PI,
      ) - Math.PI);
    if (deltas.length >= 2)
      angles.push(deltas.reduce((a, b) => a + b, 0) / deltas.length);
  }
  if (angles.length < 2) return { rotated: false };
  const mean = angles.reduce((a, b) => a + b, 0) / angles.length;
  const spread = Math.max(...angles.map((a) => Math.abs(a - mean)));
  // 阈值：均值超过 5° 且各帧一致性在 2° 内，视为真实画内旋转而非投影/抖动误差。
  return {
    rotated: Math.abs(mean) > (5 * Math.PI) / 180 && spread < (2 * Math.PI) / 180,
    meanAngleDeg: (mean * 180) / Math.PI,
    spreadDeg: (spread * 180) / Math.PI,
  };
}

// drop ∈ [0, n-2]：第 drop 与 drop+1 个采样之间漏一帧；drop = n-1：无漏帧。
function planIndexAt(first, k, drop, n) {
  return first + k + (drop < n - 1 && k > drop ? 1 : 0);
}

function evaluate(frames, planFrames, geo, samples, tol, model, drop) {
  const n = samples.length;
  const mapping = {
    offset: model.offset, drift: model.drift, firstPlanIndex: model.firstPlanIndex,
    droppedBetween: drop < n - 1 ? drop : null,
  };
  const rows = [];
  let maxErr = 0;
  for (let k = 0; k < n; k++) {
    const sample = samples[k];
    const planIdx = planIndexAt(model.firstPlanIndex, k, drop, n);
    const plan = planFrames[planIdx];
    const matches = [];
    for (const obs of sample.markers) {
      const world = frames.markerWorld[obs.name];
      if (!world) throw Error(`计划中不存在名为 ${obs.name} 的标记。`);
      const p = plannedMarkerPosition(world, plan.pose, geo);
      if (!p.visible) {
        matches.push({ name: obs.name, visible: false, observed: { x: obs.x, y: obs.y } });
        continue;
      }
      const err = Math.hypot(obs.x - p.x, obs.y - p.y);
      maxErr = Math.max(maxErr, err);
      matches.push({
        name: obs.name, visible: true,
        observed: { x: obs.x, y: obs.y },
        planned: { x: p.x, y: p.y }, error: err, withinTolerance: err <= tol,
      });
    }
    rows.push({ sampleIndex: k, clock: sample.clock, plannedIndex: planIdx, plannedTime: plan.t, matches });
  }
  return {
    mapping, rows, maxErr,
    withinTolerance: maxErr <= tol,
    inFrameRotation: detectInFrameRotation(rows),
  };
}

// 主入口：frames 为 buildTrialFrames 的计划产物，samples 为馆方原始采样（不会被修改）。
export function validateTrial(frames, samples, options = {}) {
  if (!Array.isArray(samples) || samples.length < 2) throw Error('至少需要两个采样帧。');
  samples.forEach(validFrame);
  const order = checkOrder(samples);
  if (!order.ok) return { verdict: 'rejected', reason: order.reason, samplesImmutable: true };

  const geo = frames.geo;
  const tol = normErr(options.tolerance ?? { fraction: 0.02 }, geo.size);
  const clockRange = options.clockRange ?? frames.clockRange;
  const fps = frames.fps;
  const planFrames = frames.frames;
  const n = samples.length;

  // 时钟模型：clock = offset + planTime·(1 + drift)；漂移受小幅约束。
  const maxDrift = options.maxDrift ?? 0.02;
  const clockTol = options.clockTolerance ?? 0.5 / fps;
  const candidates = [];

  // 对每个 (计划起点, 漏帧位置) 用最小二乘闭式拟合 offset 与 drift，
  // 避免漂移网格离散化把模型吸到错误的漂移值。
  for (let drop = 0; drop < n; drop++) {
    const spanCount = n - 1 + (drop < n - 1 ? 1 : 0);
    for (let first = 0; first + spanCount < planFrames.length; first++) {
      if (samples[0].clock < clockRange[0] - 1e-9) break;
      if (samples[0].clock > clockRange[1] + 1e-9) continue;
      const xs = [];
      const ys = [];
      for (let k = 0; k < n; k++) {
        const planIdx = planIndexAt(first, k, drop, n);
        xs.push(planFrames[planIdx].t);
        ys.push(samples[k].clock);
      }
      const meanX = xs.reduce((a, b) => a + b, 0) / n;
      const meanY = ys.reduce((a, b) => a + b, 0) / n;
      const sxx = xs.reduce((s, x) => s + (x - meanX) ** 2, 0);
      const sxy = xs.reduce((s, x, k) => s + (x - meanX) * (ys[k] - meanY), 0);
      const slope = sxy / sxx; // 1 + drift
      const drift = slope - 1;
      if (Math.abs(drift) > maxDrift) continue;
      const offset = meanY - slope * meanX;
      let worstClock = 0;
      for (let k = 0; k < n; k++) {
        const predicted = offset + xs[k] * slope;
        worstClock = Math.max(worstClock, Math.abs(predicted - ys[k]));
      }
      if (worstClock > clockTol) continue;
      const result = evaluate(frames, planFrames, geo, samples, tol, { offset, drift, firstPlanIndex: first }, drop);
      result.clockWorstResidual = worstClock;
      candidates.push(result);
    }
  }

  if (!candidates.length)
    return {
      verdict: 'inconclusive',
      reason: '给定时钟范围内找不到满足公共偏移+小幅漂移（含至多一次漏帧）的对齐。',
      suggestion: resamplingSuggestion(frames),
      samplesImmutable: true,
    };

  candidates.sort((a, b) => a.maxErr - b.maxErr);
  // 同一 (计划起点, 漏帧位置) 只保留误差最小的一个，漂移网格差异不算互异对齐。
  const dedup = new Map();
  for (const c of candidates) {
    const key = `${c.mapping.firstPlanIndex}:${c.mapping.droppedBetween ?? 'none'}`;
    if (!dedup.has(key)) dedup.set(key, c);
  }
  const unique = [...dedup.values()];
  const best = unique[0];
  const good = unique.filter((c) => c.withinTolerance);

  // 画内实际旋转是硬性拒收条件：只要时钟能对上（候选存在）且旋转稳定，
  // 无论是否存在多起点歧义、无论容限多少，都不能合格，也不得靠重写姿态消掉。
  const rotatedFit = unique.find((c) => c.inFrameRotation?.rotated);
  if (rotatedFit) {
    return {
      verdict: 'rejected',
      reason: `画内标记存在稳定的实际旋转（均值 ${rotatedFit.inFrameRotation.meanAngleDeg.toFixed(2)}°），时间合规也不合格。`,
      bestFit: sanitize(rotatedFit),
      samplesImmutable: true,
    };
  }

  if (!good.length) {
    return {
      verdict: 'rejected',
      reason: `最接近的对齐屏上误差 ${(best.maxErr * 100).toFixed(2)}% 画幅，超过容限 ${(tol * 100).toFixed(2)}%。`,
      bestFit: sanitize(best),
      samplesImmutable: true,
    };
  }

  // 多个互异的计划起点 => 仍有歧义，给出可补采且能区分的计划时刻。
  const distinctStarts = new Set(good.map((c) => c.mapping.firstPlanIndex));
  if (distinctStarts.size > 1) {
    return {
      verdict: 'ambiguous',
      reason: `有 ${distinctStarts.size} 个计划起点都满足容限，对齐不唯一。`,
      candidates: good.slice(0, 5).map(sanitize),
      suggestion: resamplingSuggestion(frames),
      samplesImmutable: true,
    };
  }

  return {
    verdict: 'accepted',
    reason: '时钟模型与全部可见标记的屏上误差均在容限内。',
    bestFit: sanitize(good[0]),
    tolerance: tol,
    samplesImmutable: true,
  };
}

function sanitize(result) {
  return {
    mapping: result.mapping,
    maxError: result.maxErr,
    clockWorstResidual: result.clockWorstResidual,
    inFrameRotation: result.inFrameRotation,
    rows: result.rows,
  };
}

// 选择标记几何布局区分度最大的计划时刻，便于补采一帧即可消歧。
function resamplingSuggestion(frames) {
  const { frames: planFrames, markerWorld, geo, fps } = frames;
  let best = null;
  for (const plan of planFrames) {
    const pts = [];
    for (const name of Object.keys(markerWorld)) {
      const p = plannedMarkerPosition(markerWorld[name], plan.pose, geo);
      if (p.visible) pts.push({ name, x: p.x, y: p.y });
    }
    if (pts.length < 2) continue;
    let minD = Infinity;
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++)
        minD = Math.min(minD, Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y));
    if (!best || minD > best.separation) best = { planTime: plan.t, planIndex: plan.index, separation: minD, markers: pts };
  }
  if (!best)
    return { planTime: planFrames[Math.floor(planFrames.length / 2)].t, reason: '该时段标记常不可见，建议扩大孔径重采。' };
  return {
    planTime: best.planTime,
    planIndex: best.planIndex,
    reason: `请在计划时刻 t=${best.planTime.toFixed(3)}s 补采一帧（帧号 ${best.planIndex}），该时刻标记间距最大，可区分候选对齐。`,
    fps,
  };
}

// 生成“馆方设备会看到的”采样帧：给定时钟模型、漏帧位置与可选的画内旋转角（度）。
// 仅用于测试与演练；真实验收时馆方数据走 validateTrial，本函数输出不会被当作计划姿态。
export function synthesizeSamples(frames, opts = {}) {
  const { frames: planFrames, markerWorld, geo } = frames;
  const offset = opts.offset ?? 0;
  const drift = opts.drift ?? 0;
  const startPlan = opts.startPlanIndex ?? 0;
  const count = opts.count ?? Math.min(6, planFrames.length);
  const dropAfter = opts.dropAfter ?? null; // 漏帧：该采样序号之后跳过一个计划帧
  const rotateDeg = opts.inFrameRotationDeg ?? 0;
  const jitter = opts.clockJitter ?? 0;
  const hideOne = opts.hideOne ?? false;
  const out = [];
  let planIdx = startPlan;
  for (let k = 0; k < count; k++) {
    if (dropAfter !== null && k === dropAfter + 1) planIdx += 1;
    const plan = planFrames[planIdx];
    const markers = [];
    Object.keys(markerWorld).forEach((name, mi) => {
      if (hideOne && k > 0 && mi === 2) return; // 同帧少见一个标记
      const p = plannedMarkerPosition(markerWorld[name], plan.pose, geo);
      if (!p.visible) return;
      let { x, y } = p;
      if (rotateDeg) {
        const a = (rotateDeg * Math.PI) / 180;
        const dx = x - 0.5;
        const dy = y - 0.5;
        x = 0.5 + dx * Math.cos(a) - dy * Math.sin(a);
        y = 0.5 + dx * Math.sin(a) + dy * Math.cos(a);
      }
      markers.push({ name, x, y });
    });
    out.push({
      clock: offset + plan.t * (1 + drift) + (jitter ? (Math.random() - 0.5) * jitter : 0),
      width: geo.size,
      height: geo.size,
      plannedIndex: planIdx,
      markers,
    });
    planIdx += 1;
  }
  return out;
}
