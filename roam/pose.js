// 相机姿态与锚点段插值。
// 锚点：{ t, forward:[x,y,z], up?:[x,y,z] }，forward 为画面中心视线方向（世界系单位向量），
// up 为画面上边方向（可选）。姿态用单位四元数表示，世界系 -> 相机系。
// 该表示在天顶（forward 平行世界 y 轴）和经线接缝附近均无奇点。

import {
  alignQuat, axisAngle, basisToQuat, cross, dot, projectOnPlane,
  qapplyInverse, qconj, qmul, rotationBetween, signedAngle, slerp, unit,
} from './math3d.js';
import { degrees, radians } from '../projection/angle.js';

export const ANTIPODAL_DEG = 175;

function cleanUnit(v, label) {
  if (!Array.isArray(v) || v.length !== 3 || v.some((n) => !Number.isFinite(n)))
    throw Error(`${label} 必须是三维有限数向量。`);
  return unit(v);
}

// 由视线与上边构造完整相机姿态；up 会被正交化到 forward 的切平面，极点处同样有效。
export function poseFromForwardUp(forwardRaw, upRaw) {
  const forward = cleanUnit(forwardRaw, '视线');
  if (!upRaw) throw Error('该锚点缺少画面上边，无法确定滚转。');
  const up0 = cleanUnit(upRaw, '上边');
  if (Math.abs(dot(forward, up0)) > 1 - 1e-6)
    throw Error('上边与视线近乎平行，无法确定画面朝向。');
  const up = projectOnPlane(up0, forward);
  const right = unit(cross(up, forward));
  const forwardOrtho = unit(cross(right, up)); // 保证三基严格正交归一
  return basisToQuat(right, up, forwardOrtho);
}

export function anchorPose(anchor) {
  if (anchor.pose) return anchor.pose;
  return poseFromForwardUp(anchor.forward, anchor.up);
}

function basis(q) {
  const forward = qapplyInverse(q, [0, 0, 1]);
  const up = qapplyInverse(q, [0, 1, 0]);
  const right = qapplyInverse(q, [1, 0, 0]);
  return { right, up, forward };
}

// 同视线、不同上边：在 forward 切平面内做最短有符号滚转插值。
function sameForwardPose(q0, q1, t) {
  const b0 = basis(q0);
  const b1 = basis(q1);
  // 左乘相机系旋转时，旋转角方向与上边的有符号角相反。
  const angle = -signedAngle(b0.up, b1.up, b0.forward);
  const rel = axisAngle([0, 0, 1], angle); // 相机系绕前轴滚转，左乘姿态
  return qmul(slerp([0, 0, 0, 1], rel, t), q0);
}

// 单段姿态求解。返回 { q0, q1, forward0, forward1, totalRollDeg, angleDeg, kind, note }。
// 近反向且没有可定侧旁证（sideHint 或中间锚点）时抛出 ANTIPODAL_AMBIGUOUS。
export function solveSegment(a, b, options = {}) {
  const threshold = radians(options.antipodalDeg ?? ANTIPODAL_DEG);
  const f0 = cleanUnit(a.forward, '视线');
  const f1 = cleanUnit(b.forward, '视线');
  const d = Math.acos(Math.max(-1, Math.min(1, dot(f0, f1))));
  const sameForward = d < 1e-9;

  const q0 = anchorPose(a);
  const q1 = anchorPose(b);

  if (sameForward) {
    const b0 = basis(q0);
    const b1 = basis(q1);
    const totalRoll = signedAngle(b0.up, b1.up, b0.forward);
    return {
      q0, q1, forward0: f0, forward1: f1,
      angleDeg: 0, totalRollDeg: degrees(totalRoll),
      kind: 'same-forward', note: '两端视线相同，仅上边（滚转）不同。',
    };
  }

  if (d > threshold) {
    const e = new Error(
      `视线近反向（夹角 ${degrees(d).toFixed(2)}°）且缺少旁证，无法确定绕哪一侧经过，请人工补标侧点。`,
    );
    e.code = 'ANTIPODAL_AMBIGUOUS';
    e.angleDeg = degrees(d);
    e.span = [a.t, b.t];
    throw e;
  }

  // 最短弧把 f0 带到 f1；sideHint 须垂直于两条视线，用来明确绕行侧。
  let qF;
  if (options.sideHint) {
    const ax = unit(options.sideHint);
    const natural = unit(cross(f0, f1));
    if (Math.abs(dot(ax, f0)) > 1e-6 || Math.abs(dot(ax, f1)) > 1e-6)
      throw Error('侧点轴必须同时垂直于两端视线。');
    const sign = dot(ax, natural) >= 0 ? 1 : -1;
    qF = axisAngle(ax, sign * d);
  } else {
    qF = rotationBetween(f0, f1);
  }
  // 末端沿最短弧平行输运后的姿态：
  // 世界系旋转 qF 作用于 world→camera 姿态 q0，右乘 qF⁻¹。
  const qTransported = qmul(q0, qconj(qF));
  // 在末端视线切平面上，输运上边到目标上边的有符号角；左乘相机系旋转时取反。
  const upTransport = qapplyInverse(qTransported, [0, 1, 0]);
  const upTarget = qapplyInverse(q1, [0, 1, 0]);
  let roll = -signedAngle(upTransport, upTarget, f1);
  roll = Math.atan2(Math.sin(roll), Math.cos(roll));

  return {
    q0, q1, forward0: f0, forward1: f1,
    angleDeg: degrees(d), totalRollDeg: degrees(roll),
    kind: d > radians(90) ? 'over-pole' : 'general',
    note: options.sideHint ? '已按人工侧点选择绕行侧。' : '最短弧插值，跨经线接缝由向量运算自然处理。',
    roll, qF,
  };}

// 段内任意 u∈[0,1] 的姿态。
// 先把起点姿态沿视线最短弧平行输运到 u，再在相机系前轴上叠加线性滚转；
// 该式在 u=0、u=1 分别精确收敛到 q0、q1，全程连续，可越过天顶与经线接缝。
export function interpolateSegment(seg, u) {
  if (seg.kind === 'same-forward') return sameForwardPose(seg.q0, seg.q1, u);
  const fMid = slerp(seg.forward0, seg.forward1, u);
  const qFmid = rotationBetween(seg.forward0, fMid);
  const qTransported = qmul(seg.q0, qconj(qFmid));
  // 相机系前轴滚转左乘到姿态上；u=1 时与锚点 q1 精确一致。
  const rollCam = axisAngle([0, 0, 1], seg.roll * u);
  return qmul(rollCam, qTransported);
}

// 由锚点序列建立完整漫游：逐段求解 + 速率可行性检查。
// limits: { maxOrientDegPerSec, maxRollDegPerSec, fps }
export function buildRoam(anchorsRaw, limits) {
  if (!Array.isArray(anchorsRaw) || anchorsRaw.length < 2)
    throw Error('漫游至少需要两个带时刻的锚点。');
  const anchors = anchorsRaw.map((a) => ({ ...a }));
  for (let i = 1; i < anchors.length; i++) {
    if (!(anchors[i].t > anchors[i - 1].t))
      throw Error(`锚点时刻必须严格递增（第 ${i - 1}、${i} 个）。`);
  }
  validateLimits(limits);

  const segments = [];
  const ambiguity = [];
  const infeasible = [];
  for (let i = 0; i < anchors.length - 1; i++) {
    let seg;
    try {
      seg = solveSegment(anchors[i], anchors[i + 1]);
    } catch (err) {
      if (err.code !== 'ANTIPODAL_AMBIGUOUS') throw err;
      ambiguity.push({ index: i, span: err.span, angleDeg: err.angleDeg, reason: err.message });
      continue;
    }
    const dt = anchors[i + 1].t - anchors[i].t;
    const check = checkSegmentRates(seg, dt, limits);
    segments.push({ index: i, span: [anchors[i].t, anchors[i + 1].t], dt, ...seg, ...check });
    if (!check.feasible)
      infeasible.push({ index: i, span: seg.span ?? [anchors[i].t, anchors[i + 1].t], ...check });
  }

  const duration = anchors[anchors.length - 1].t - anchors[0].t;
  return {
    anchors, limits, duration,
    start: anchors[0].t, segments, ambiguity, infeasible,
    feasible: ambiguity.length === 0 && infeasible.length === 0,
  };
}

export function validateLimits(limits) {
  for (const key of ['maxOrientDegPerSec', 'maxRollDegPerSec', 'fps'])
    if (!Number.isFinite(limits?.[key]) || limits[key] <= 0)
      throw Error(`速率参数 ${key} 必须为正数。`);
}

// 用段内稠密采样估计最严的逐帧朝向差与滚转速度，并给出理论下界。
export function checkSegmentRates(seg, dt, limits) {
  const steps = Math.max(64, Math.ceil(dt * limits.fps * 4));
  let maxOrient = 0;
  let maxRoll = 0;
  let prevQ = null;
  for (let k = 0; k <= steps; k++) {
    const u = k / steps;
    const rawQ = interpolateSegment(seg, u);
    const q = prevQ ? alignQuat(rawQ, prevQ) : rawQ;
    if (prevQ) {
      const stepDt = (dt / steps);
      maxOrient = Math.max(maxOrient, relativeAngle(prevQ, q) / stepDt);
      // 相机系相对扭转 d = q ∘ prevQ⁻¹，其前轴分量为相邻帧滚转角（取最短弧）。
      const rel = qmul(q, qconj(prevQ));
      const rollAngle = degrees(Math.atan2(Math.sin(2 * Math.atan2(rel[2], rel[3])),
        Math.cos(2 * Math.atan2(rel[2], rel[3]))));
      maxRoll = Math.max(maxRoll, Math.abs(rollAngle) / stepDt);
    }
    prevQ = q;
  }
  const orientBound = seg.angleDeg / dt + Math.abs(seg.totalRollDeg) / dt;
  const rollBound = Math.abs(seg.totalRollDeg) / dt;
  const orientLimit = limits.maxOrientDegPerSec;
  const rollLimit = limits.maxRollDegPerSec;
  return {
    maxOrientDegPerSec: maxOrient,
    maxRollDegPerSec: maxRoll,
    lowerBoundDegPerSec: { orient: orientBound, roll: rollBound },
    feasible: maxOrient <= orientLimit + 1e-9 && maxRoll <= rollLimit + 1e-9,
    violations: [
      ...(maxOrient > orientLimit + 1e-9
        ? [{ kind: 'orient', required: maxOrient, limit: orientLimit }] : []),
      ...(maxRoll > rollLimit + 1e-9
        ? [{ kind: 'roll', required: maxRoll, limit: rollLimit }] : []),
    ],
  };
}

function relativeAngle(qA, qB) {
  const r = qmul(qconj(qA), qB);
  const w = Math.max(-1, Math.min(1, r[3]));
  return (2 * Math.acos(Math.abs(w)) * 180) / Math.PI;
}

// 在漫游时间轴上取完整相机姿态（同一函数供拖动预览与逐帧出图共用）。
export function poseAt(roam, time) {
  if (roam.ambiguity.length) throw Error('存在未解决的近反向锚点对，无法插值。');
  // 锚点时刻直接返回其精确姿态，避免在两段边界取到另一侧的插值。
  const exact = roam.anchors.find((a) => Math.abs(a.t - time) <= 1e-12);
  if (exact) return anchorPose(exact);
  const seg = roam.segments.find((s) => time > s.span[0] && time < s.span[1])
    ?? roam.segments[roam.segments.length - 1];
  const u = Math.max(0, Math.min(1, (time - seg.span[0]) / seg.dt));
  return interpolateSegment(seg, u);
}

export function poseBasis(q) {
  return {
    right: qapplyInverse(q, [1, 0, 0]),
    up: qapplyInverse(q, [0, 1, 0]),
    forward: qapplyInverse(q, [0, 0, 1]),
  };
}

// 按 fps 生成逐帧计划（两端都取），每帧含时刻、姿态与逐帧朝向差/滚转速度。
export function sampleFrames(roam) {
  const { fps } = roam.limits;
  const count = Math.round(roam.duration * fps) + 1;
  const frames = [];
  let prevQ = null;
  let prevT = null;
  for (let i = 0; i < count; i++) {
    const t = roam.start + i / fps;
    const rawQ = poseAt(roam, t);
    const q = prevQ ? alignQuat(rawQ, prevQ) : rawQ; // 消除四元数双覆盖符号跳变
    const frame = { index: i, t, pose: q, ...poseBasis(q) };
    if (prevQ) {
      frame.orientDeltaDeg = relativeAngle(prevQ, q);
      const rel = qmul(q, qconj(prevQ));
      const rawRoll = 2 * Math.atan2(rel[2], rel[3]);
      const shortestRoll = Math.atan2(Math.sin(rawRoll), Math.cos(rawRoll));
      frame.rollRateDegPerSec = Math.abs(degrees(shortestRoll)) / (t - prevT);
    } else {
      frame.orientDeltaDeg = 0;
      frame.rollRateDegPerSec = 0;
    }
    frames.push(frame);
    prevQ = q;
    prevT = t;
  }
  return frames;
}
