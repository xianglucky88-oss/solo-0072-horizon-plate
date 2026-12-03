// 竖版重排的射线几何。坐标与 projection/sphere.js 保持一致：
// x=东（经度 0 方向）、y=天顶（纬度 +90）、z=经度 0 的水平前向。
import {cross, dot, norm, scale, unit} from '../vector.js';
import {mod, radians} from '../angle.js';

export const deg = rad => rad * 180 / Math.PI;

// 等距柱状归一化坐标 (u,v) -> 单位视线射线（天然处理经度周期接缝）。
export function rayFromUV(u, v) {
  const lon = (mod(u, 1) - .5) * 2 * Math.PI;
  const lat = (.5 - v) * Math.PI;
  const cl = Math.cos(lat);
  return [Math.sin(lon) * cl, Math.sin(lat), Math.cos(lon) * cl];
}

export function uvFromRay(ray) {
  const n = norm(ray);
  const x = ray[0] / n, y = Math.max(-1, Math.min(1, ray[1] / n)), z = ray[2] / n;
  return [mod(.5 + Math.atan2(x, z) / (2 * Math.PI), 1), .5 - Math.asin(y) / Math.PI];
}

// 水平保持（无滚转）的 rectilinear 相机基。yaw/pitch 为角度。
// 返回 forward/right/up 与每像素张角（以半像宽归一的 tan 值在 view 中另算）。
export function levelBasis(yawDeg, pitchDeg) {
  const yaw = radians(yawDeg), pitch = radians(pitchDeg);
  const cp = Math.cos(pitch);
  const forward = [Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp];
  const right = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const up = cross(right, forward); // 无滚转时即真实天顶在像面上的方向
  return {forward, right, up, yaw: yawDeg, pitch: pitchDeg};
}

// 照片像素 (x,y)（像素中心坐标，原点左上）-> 相机系归一像面坐标 (h,v)。
// verticalFov 为该照片的垂直视场（度）；竖边对应 ±tan(vFov/2)。
export function photoPlane(width, height, verticalFov) {
  const tanV = Math.tan(radians(verticalFov) / 2);
  const tanH = tanV * width / height;
  return {
    tanV, tanH,
    xyToHV(x, y) {
      return [(2 * (x + .5) - width) / height * tanV, (height - 2 * (y + .5)) / height * tanV];
    },
    hvToXY(h, v) {
      return [width / 2 + h * height / (2 * tanV) - .5, height / 2 - v * height / (2 * tanV) - .5];
    },
  };
}

export function rayFromHV(basis, h, v) {
  return unit([0, 1, 2].map(i => basis.forward[i] + basis.right[i] * h + basis.up[i] * v));
}

export function rayFromPhoto(basis, plane, x, y) {
  const [h, v] = plane.xyToHV(x, y);
  return rayFromHV(basis, h, v);
}

// 射线投影到相机系像面；朝向相机后方（dot<=0）返回 null。
export function hvFromRay(basis, ray) {
  const f = dot(basis.forward, ray);
  if (f <= 1e-12) return null;
  const h = dot(basis.right, ray) / f;
  const v = dot(basis.up, ray) / f;
  return [h, v];
}

// 给定目标射线 target 与像面坐标 (h0,v0)，解析求解零滚转（无滚转、保持水平）
// rectilinear 相机的 yaw/pitch，使该射线恰好落在 (h0,v0)。返回角度（度）或 null。
//
// 相机基：f=[sy cp,sp,cy cp]，r=[cy,0,-sy]，u=r×f=[-sy sp,cp,-cy sp]。
// 令 w=f+h0 r+v0 u，t=w/|w|。其水平部分（x,z）=g·[sy,cy]，其中 g=cp-h0 sp；
// 竖直部分 = sp+v0 cp。于是对单位目标 t（水平模 rho、方位 lonT、俯仰正切 T）：
//   yaw = lonT - atan2(h0, g)
//   T   = (sp + v0 cp) / g，  sp²+cp²=1。
export function solveLevelBasis(target, h0, v0) {
  const t = unit(target);
  const rho = Math.hypot(t[0], t[2]);
  if (rho < 1e-12) return null; // 目标近天顶/地底，水平基无法稳定定向
  const lonT = Math.atan2(t[0], t[2]);
  const T = t[1] / rho;
  // 由 (sp+v0 cp)=T g、g=cp-h0 sp、sp²+cp²=1 解出 Lam=sp/g。
  const Lam = T * Math.sqrt((1 + v0 * v0 + h0 * h0) / (1 + T * T));
  const g2 = Math.max(0, 1 + v0 * v0 - Lam * Lam);
  for (const sign of [1, -1]) {
    const g = sign * Math.sqrt(g2);
    const sp = (Lam + v0 * g) / (1 + v0 * v0);
    const cp = (g - v0 * Lam) / (1 + v0 * v0);
    const pitch = Math.atan2(sp, cp);
    if (cp <= 1e-9 || Math.abs(pitch) >= radians(89)) continue; // 只取朝前的近水平根
    const yaw = lonT - Math.atan2(h0, g);
    const basis = levelBasis(deg(yaw), deg(pitch));
    if (dot(basis.forward, t) <= 1e-9) continue;
    const hv = hvFromRay(basis, t);
    if (hv && Math.hypot(hv[0] - h0, hv[1] - v0) < 1e-6) {
      return {yaw: deg(yaw), pitch: deg(pitch)};
    }
  }
  return null;
}

// 两条射线间的夹角（度）。
export function angleBetween(r1, r2) {
  return deg(Math.acos(Math.max(-1, Math.min(1, dot(unit(r1), unit(r2))))));
}

// 两光轴（forward 单位向量）之间的转动角（度）。
export function axisRotation(f1, f2) {
  return angleBetween(f1, f2);
}

export {unit, cross, dot, scale};
