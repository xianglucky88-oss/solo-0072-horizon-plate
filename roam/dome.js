// 穹顶母版（dome master）等距鱼眼投影与渲染。
// 画面为正方形，中心对应相机视线；r/R = 与视线夹角 / 最大孔径角。
// 姿态完全由四元数决定，故视线正对天顶时仍有明确的画面上边。
// 拖动预览与最终输出图都调用本模块同一组函数，保证同一时刻姿态一致。

import { qapplyInverse, qapply, unit } from './math3d.js';
import { toRay, toUV } from '../projection/sphere.js';
import { bilinear } from '../projection/bilinear.js';
import { nearest } from '../projection/nearest.js';

export const DEFAULT_APERTURE_DEG = 180;

export function domeGeometry(size, apertureDeg = DEFAULT_APERTURE_DEG) {
  if (!Number.isInteger(size) || size < 16 || size > 4096)
    throw Error('穹顶母版边长须为 16–4096 的整数。');
  if (!(apertureDeg > 0 && apertureDeg <= 180))
    throw Error('孔径角须在 (0,180] 度。');
  return { size, R: size / 2, apertureRad: (apertureDeg * Math.PI) / 180 };
}

// 世界方向 -> 穹顶画面像素坐标（含小数）；超出孔径角返回 null。
export function worldToDome(worldDir, pose, geo) {
  const c = qapply(pose, unit(worldDir)); // 世界 -> 相机系（单位向量）
  const cosAngle = Math.max(-1, Math.min(1, c[2]));
  const angle = Math.acos(cosAngle);
  if (angle > geo.apertureRad + 1e-12) return null;
  const r = (angle / geo.apertureRad) * geo.R;
  // 与 domePixelRay 互逆：切平面方向须除以 sin(angle) 还原单位方向的 xy 分量。
  const sinAngle = Math.sin(angle);
  const nx = sinAngle > 1e-12 ? c[0] / sinAngle : 0;
  const ny = sinAngle > 1e-12 ? c[1] / sinAngle : 0;
  return {
    x: geo.R + r * nx,
    y: geo.R - r * ny,
    angleDeg: (angle * 180) / Math.PI,
  };
}

// 画面像素 -> 该像素中心对应的世界射线（预览/出图共用）。
export function domePixelRay(pose, x, y, geo) {
  const dx = (x + 0.5 - geo.R) / geo.R;
  const dy = (geo.R - (y + 0.5)) / geo.R;
  const r = Math.hypot(dx, dy);
  if (r > 1) return null;
  const angle = r * geo.apertureRad;
  const cam = r === 0
    ? [0, 0, 1]
    : unit([(dx / r) * Math.sin(angle), (dy / r) * Math.sin(angle), Math.cos(angle)]);
  return qapplyInverse(pose, cam);
}

// 计划帧上的有名字标记位置（归一化 0..1，含小数）。
export function plannedMarkerPosition(worldDir, pose, geo) {
  const p = worldToDome(worldDir, pose, geo);
  if (!p) return { visible: false };
  return { visible: true, x: p.x / geo.size, y: p.y / geo.size, angleDeg: p.angleDeg };
}

// 从 2:1 等距柱状源图渲染一帧穹顶母版；圆外像素 alpha=0。
export function renderDomeFrame(source, pose, options = {}) {
  const geo = domeGeometry(options.size ?? 1024, options.apertureDeg ?? DEFAULT_APERTURE_DEG);
  const sample = options.sampling === 'nearest' ? nearest : bilinear;
  const pixels = new Uint8ClampedArray(geo.size * geo.size * 4);
  for (let y = 0; y < geo.size; y++) {
    for (let x = 0; x < geo.size; x++) {
      const ray = domePixelRay(pose, x, y, geo);
      const off = 4 * (y * geo.size + x);
      if (!ray) {
        pixels.set([0, 0, 0, 0], off);
        continue;
      }
      const [u, v] = toUV(ray);
      sample(source, u, v, pixels, off);
    }
  }
  return { width: geo.size, height: geo.size, pixels, geo };
}

// 不依赖源图的程序化星场/地景测试图（等距柱状），供无素材时验收渲染。
export function proceduralSource(width = 2048) {
  const height = width / 2;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const lat = (0.5 - v) * Math.PI;
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const ray = toRay(u, v);
      const sky = Math.max(0, lat);
      const ground = Math.max(0, -lat);
      const band = Math.abs(lat) < 0.02 ? 1 : 0;
      const star = Math.sin(ray[0] * 127.1 + ray[1] * 311.7 + ray[2] * 74.7) > 0.995 ? 90 : 0;
      const r = Math.min(255, 12 + sky * 40 + band * 200 + star);
      const g = Math.min(255, 18 + sky * 70 + band * 180 + star);
      const b = Math.min(255, 38 + sky * 120 + band * 120 + star);
      data.set([r, g, Math.max(b, ground * 60), 255], 4 * (y * width + x));
    }
  }
  return { width, height, data };
}

// 输出二进制 PPM（P6），无第三方依赖即可落盘检查；圆外为黑。
export function encodePPM(frame) {
  const { width, height, pixels } = frame;
  const head = Buffer.from(`P6\n${width} ${height}\n255\n`);
  const body = Buffer.alloc(width * height * 3);
  for (let i = 0, j = 0; i < pixels.length; i += 4, j += 3) {
    body[j] = pixels[i];
    body[j + 1] = pixels[i + 1];
    body[j + 2] = pixels[i + 2];
  }
  return Buffer.concat([head, body]);
}

// 调试用：在帧上叠加计划标记（十字 + 名字首字），返回新像素缓冲。
export function overlayMarkers(frame, markers) {
  const { width, pixels } = frame;
  const out = new Uint8ClampedArray(pixels);
  for (const m of markers) {
    if (!m.visible) continue;
    const cx = Math.round(m.x * width);
    const cy = Math.round(m.y * width);
    for (let d = -6; d <= 6; d++) {
      paint(out, width, cx + d, cy, [255, 64, 64]);
      paint(out, width, cx, cy + d, [64, 255, 64]);
    }
  }
  return out;
}

function paint(buf, width, x, y, rgb) {
  if (x < 0 || y < 0 || x >= width || y >= width) return;
  const off = 4 * (y * width + x);
  buf.set([...rgb, 255], off);
}
