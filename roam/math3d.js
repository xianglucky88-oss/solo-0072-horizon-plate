// 漫游子系统的三维数学工具：向量与单位四元数。
// 约定：四元数 q=[x,y,z,w] 表示世界系 -> 相机系的旋转；
// 相机系 x=右、y=上、z=前（与既有 projection/camera.js 一致）。

export const EPS = 1e-12;

export const add = (a, b) => a.map((x, i) => x + b[i]);
export const sub = (a, b) => a.map((x, i) => x - b[i]);
export const scale = (a, n) => a.map((x) => x * n);
export const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = (a) => Math.sqrt(a.reduce((s, x) => s + x * x, 0));
export const unit = (a) => {
  const n = norm(a);
  if (n < EPS) throw Error('零向量无法归一化。');
  return scale(a, 1 / n);
};

// 有符号夹角，绕 axis 正向为正；axis 不必归一化，但须与 a、b 都近似垂直。
export function signedAngle(a, b, axis) {
  const n = unit(axis);
  const base = Math.atan2(dot(cross(a, b), n), dot(a, b));
  return Math.atan2(Math.sin(base), Math.cos(base));
}

// 四元数乘法（先 a 后 b：R = Rb ∘ Ra）。
export function qmul(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
export const qconj = (q) => [-q[0], -q[1], -q[2], q[3]];
export const qapply = (q, v) => {
  const [x, y, z, w] = q;
  const vq = [x, y, z];
  const t = scale(cross(vq, v), 2);
  return add(add(v, scale(t, w)), cross(vq, t));
};
// 相机系 -> 世界系。
export const qapplyInverse = (q, v) => qapply(qconj(q), v);

// 绕单位轴 axis 旋转 angle 的四元数。
export function axisAngle(axis, angle) {
  const n = unit(axis);
  const h = angle / 2;
  const s = Math.sin(h);
  return [n[0] * s, n[1] * s, n[2] * s, Math.cos(h)];
}

// 把单位向量 from 转到单位向量 to 的最短旋转；近反向时必须显式给转轴。
export function rotationBetween(from, to, fallbackAxis) {
  const a = unit(from);
  const b = unit(to);
  const d = Math.max(-1, Math.min(1, dot(a, b)));
  if (d > 1 - 1e-10) return [0, 0, 0, 1];
  if (d < -1 + 1e-9) {
    const ax = fallbackAxis
      ? unit(fallbackAxis)
      : Math.abs(a[1]) < 0.9
        ? unit(cross(a, [0, 1, 0]))
        : unit(cross(a, [1, 0, 0]));
    return axisAngle(ax, Math.PI);
  }
  const ax = unit(cross(a, b));
  const ang = Math.acos(d);
  return axisAngle(ax, ang);
}

// 单位四元数球面插值，始终取最短弧。
export function slerp(q0, q1, t) {
  let cos = dot(q0, q1);
  let end = q1;
  if (cos < 0) {
    end = scale(q1, -1);
    cos = -cos;
  }
  if (cos > 1 - 1e-10) {
    return unit(add(scale(q0, 1 - t), scale(end, t)));
  }
  const theta = Math.acos(Math.min(1, cos));
  const s0 = Math.sin((1 - t) * theta) / Math.sin(theta);
  const s1 = Math.sin(t * theta) / Math.sin(theta);
  return add(scale(q0, s0), scale(end, s1));
}

// 让 q 与参考四元数取同一覆盖分支（点积为正），消除 ±q 的符号跳变。
export function alignQuat(q, reference) {
  return dot(q, reference) < 0 ? scale(q, -1) : q;
}

// 两个姿态之间的旋转角（度，0..180）。
export function relativeAngleDeg(qA, qB) {
  const r = qmul(qconj(qA), qB);
  const w = Math.max(-1, Math.min(1, r[3]));
  return (2 * Math.acos(Math.abs(w)) * 180) / Math.PI;
}

// 相机三基（右、上、前，世界系）转姿态四元数。
export function basisToQuat(right, up, forward) {
  // 旋转矩阵 R 的列依次为相机基（右、上、前）在世界系中的坐标：
  // R = | right.x up.x forward.x |
  //     | right.y up.y forward.y |
  //     | right.z up.z forward.z |
  // 姿态四元数表示世界 -> 相机，即 Rᵀ；转置矩阵的四元数等于原四元数的共轭，
  // 这里直接对 R 求四元数后取共轭，保证与 quatToBasis 的互逆关系。
  const m = [
    right[0], up[0], forward[0],
    right[1], up[1], forward[1],
    right[2], up[2], forward[2],
  ];
  return qconj(matrixToQuat(m));
}

export function quatToBasis(q) {
  const [x, y, z, w] = q;
  // q 表示世界 -> 相机；相机 -> 世界用共轭 q'，其矩阵列即相机基的世界坐标。
  const c = qconj(q);
  const [a, b, cc, d] = c;
  const m00 = 1 - 2 * (b * b + cc * cc);
  const m01 = 2 * (a * b - cc * d);
  const m02 = 2 * (a * cc + b * d);
  const m10 = 2 * (a * b + cc * d);
  const m11 = 1 - 2 * (a * a + cc * cc);
  const m12 = 2 * (b * cc - a * d);
  const m20 = 2 * (a * cc - b * d);
  const m21 = 2 * (b * cc + a * d);
  const m22 = 1 - 2 * (a * a + b * b);
  return {
    right: [m00, m10, m20],
    up: [m01, m11, m21],
    forward: [m02, m12, m22],
  };
}

// 输入行主序旋转矩阵（列为相机基的世界坐标），返回其对应四元数。
function matrixToQuat(m) {
  const t = m[0] + m[4] + m[8];
  let x;
  let y;
  let z;
  let w;
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2;
    w = 0.25 * s;
    x = (m[7] - m[5]) / s;
    y = (m[2] - m[6]) / s;
    z = (m[3] - m[1]) / s;
  } else if (m[0] > m[4] && m[0] > m[8]) {
    const s = Math.sqrt(1 + m[0] - m[4] - m[8]) * 2;
    x = 0.25 * s;
    w = (m[7] - m[5]) / s;
    y = (m[1] + m[3]) / s;
    z = (m[6] + m[2]) / s;
  } else if (m[4] > m[8]) {
    const s = Math.sqrt(1 + m[4] - m[0] - m[8]) * 2;
    y = 0.25 * s;
    w = (m[2] - m[6]) / s;
    x = (m[1] + m[3]) / s;
    z = (m[5] + m[7]) / s;
  } else {
    const s = Math.sqrt(1 + m[8] - m[0] - m[4]) * 2;
    z = 0.25 * s;
    w = (m[3] - m[1]) / s;
    x = (m[6] + m[2]) / s;
    y = (m[5] + m[7]) / s;
  }
  return unit([x, y, z, w]);
}

// 把任意向量 v 投影到与单位法向 n 垂直的平面并归一化。
export function projectOnPlane(v, n) {
  const p = sub(v, scale(n, dot(v, n)));
  return unit(p);
}
