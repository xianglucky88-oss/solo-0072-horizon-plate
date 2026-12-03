// 竖版成品渲染与点查。留边像素 alpha=0 且绝不回查源图；
// 内容像素、预览、点查、PNG 全部走同一照片位置（reconstruct 出的同一相机）。
import {levelBasis, photoPlane, uvFromRay} from './geometry.js';
import {reconstruct} from './solver.js';
import {bilinear} from '../bilinear.js';
import {nearest} from '../nearest.js';

function sampler(name) {
  if (name === 'nearest') return nearest;
  if (name === 'bilinear') return bilinear;
  throw Error('采样方式无效。');
}

// 输出整张竖版 RGBA：留边全透明，仅中间照片写全景内容。
export function renderPortrait(source, normalizedJob, sheetId, solution) {
  const job = normalizedJob.job ?? normalizedJob;
  const {sheet, basis, plane} = reconstruct(job, sheetId, solution);
  const sample = sampler(job.sampling);
  const {width: W, height: H} = job.portrait;
  const pixels = new Uint8ClampedArray(W * H * 4); // 留边天然为 0（透明）
  for (let y = 0; y < sheet.photo.height; y++) {
    for (let x = 0; x < sheet.photo.width; x++) {
      const [h, v] = plane.xyToHV(x, y);
      const ray = basis.forward.map((f, i) => f + basis.right[i] * h + basis.up[i] * v);
      const [u, vv] = uvFromRay(ray);
      const cx = sheet.photo.x + x, cy = sheet.photo.y + y;
      sample(source, u, vv, pixels, 4 * (cy * W + cx));
    }
  }
  return {width: W, height: H, pixels, sheet};
}

// 缩小预览：先按同一照片位置全尺寸渲染，再盒式降采样；透明留边保持透明。
export function renderPreview(source, normalizedJob, sheetId, solution, maxSide = 480) {
  const full = renderPortrait(source, normalizedJob, sheetId, solution);
  const scale = Math.min(1, maxSide / Math.max(full.width, full.height));
  if (scale === 1) return full;
  const w = Math.max(1, Math.round(full.width * scale));
  const h = Math.max(1, Math.round(full.height * scale));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y / scale), y1 = Math.max(y0 + 1, Math.floor((y + 1) / scale));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x / scale), x1 = Math.max(x0 + 1, Math.floor((x + 1) / scale));
      let r = 0, g = 0, b = 0, a = 0, count = 0;
      for (let yy = y0; yy < Math.min(y1, full.height); yy++) {
        for (let xx = x0; xx < Math.min(x1, full.width); xx++) {
          const i = 4 * (yy * full.width + xx);
          r += full.pixels[i]; g += full.pixels[i + 1]; b += full.pixels[i + 2]; a += full.pixels[i + 3];
          count++;
        }
      }
      const o = 4 * (y * w + x);
      out[o] = r / count; out[o + 1] = g / count; out[o + 2] = b / count; out[o + 3] = a / count;
    }
  }
  return {width: w, height: h, pixels: out, sheet: full.sheet};
}

// 成片点查：落进留边直接返回 margin，不回查源图；内容区给出与成像一致的源图位置。
export function probePortrait(source, normalizedJob, sheetId, solution, canvasX, canvasY) {
  const job = normalizedJob.job ?? normalizedJob;
  const {sheet, basis, plane} = reconstruct(job, sheetId, solution);
  const localX = canvasX - sheet.photo.x;
  const localY = canvasY - sheet.photo.y;
  if (localX < 0 || localY < 0 || localX >= sheet.photo.width || localY >= sheet.photo.height) {
    return {zone: 'margin', x: canvasX, y: canvasY};
  }
  const [h, v] = plane.xyToHV(localX, localY);
  const ray = basis.forward.map((f, i) => f + basis.right[i] * h + basis.up[i] * v);
  const [u, vv] = uvFromRay(ray);
  return {
    zone: 'content',
    x: canvasX,
    y: canvasY,
    sourceColumn: Math.min(source.width - 1, Math.floor(u * source.width)),
    sourceRow: Math.min(source.height - 1, Math.floor(vv * source.height)),
    u, v: vv,
    longitude: (u - .5) * 360,
    latitude: (.5 - vv) * 180,
  };
}

// 旧横版独立复算（v1 记录照常打开）：由旧取景重建照片像素 -> 源图位置。
export function probeLegacy(source, landscape, x, y) {
  const basis = levelBasis(landscape.view.yaw, landscape.view.pitch);
  const plane = photoPlane(landscape.width, landscape.height, landscape.verticalFov);
  const [h, v] = plane.xyToHV(x, y);
  const ray = basis.forward.map((f, i) => f + basis.right[i] * h + basis.up[i] * v);
  const [u, vv] = uvFromRay(ray);
  return {
    zone: 'content', x, y,
    sourceColumn: Math.min(source.width - 1, Math.floor(u * source.width)),
    sourceRow: Math.min(source.height - 1, Math.floor(vv * source.height)),
    u, v: vv, longitude: (u - .5) * 360, latitude: (.5 - vv) * 180,
  };
}
