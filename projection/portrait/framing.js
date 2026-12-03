// 竖版工艺单与取景框的数据结构及校验。
// 成品尺寸固定（portrait.width × portrait.height，竖版）。
// 每张工艺单给出不对称留边 {top,right,bottom,left}（像素，透明），
// 中间照片占 portrait 去除四边后的矩形，只有该矩形内有全景内容。
function assertInt(name, n, min, max) {
  if (!Number.isInteger(n) || n < min || n > max) throw Error(`${name} 需为 ${min}–${max} 的整数像素。`);
}

export function normalizeSheet(sheet, canvas) {
  if (!sheet || typeof sheet !== 'object') throw Error('工艺单格式无效。');
  const m = sheet.margins;
  if (!m) throw Error(`工艺单 ${sheet.id ?? ''} 缺少留边。`);
  for (const key of ['top', 'right', 'bottom', 'left']) assertInt(`留边 ${key}`, m[key], 0, Math.max(canvas.width, canvas.height));
  const photoX = m.left;
  const photoY = m.top;
  const photoW = canvas.width - m.left - m.right;
  const photoH = canvas.height - m.top - m.bottom;
  if (photoW < 16 || photoH < 16) throw Error(`工艺单 ${sheet.id} 留边过大，中间照片不足 16 像素。`);
  if (photoW >= photoH) throw Error(`工艺单 ${sheet.id} 的中间照片必须是竖幅。`);
  const vfov = sheet.verticalFov;
  if (!vfov || !Number.isFinite(vfov.min) || !Number.isFinite(vfov.max) ||
      vfov.min < 20 || vfov.max > 170 || vfov.min > vfov.max) {
    throw Error(`工艺单 ${sheet.id} 的允许垂直视场范围无效。`);
  }
  return {
    id: sheet.id,
    margins: {...m},
    photo: {x: photoX, y: photoY, width: photoW, height: photoH},
    verticalFov: {min: vfov.min, max: vfov.max},
  };
}

export function normalizeJob(job) {
  if (!job || typeof job !== 'object') throw Error('竖版任务格式无效。');
  const canvas = job.portrait;
  if (!canvas) throw Error('缺少竖版成品尺寸 portrait。');
  assertInt('竖版宽', canvas.width, 32, 2000);
  assertInt('竖版高', canvas.height, 32, 4000);
  if (canvas.width >= canvas.height) throw Error('成品必须是竖版（高大于宽）。');
  if (!Array.isArray(job.sheets) || job.sheets.length === 0) throw Error('至少需要一张工艺单。');
  const sheets = job.sheets.map(s => normalizeSheet(s, canvas));

  // 旧横版：像素坐标中的多边形、主视觉点，以及旧取景（用于独立恢复与光轴比较）。
  const landscape = job.landscape;
  if (!landscape) throw Error('缺少旧横版记录 landscape。');
  assertInt('横版宽', landscape.width, 16, 4000);
  assertInt('横版高', landscape.height, 16, 4000);
  if (landscape.width <= landscape.height) throw Error('landscape 必须是已批准的横图。');
  if (!Array.isArray(landscape.regions) || landscape.regions.length < 2) throw Error('至少需要两个必须保留的多边形区域。');
  const regions = landscape.regions.map((r, i) => normalizeRegion(r, i, landscape));
  if (new Set(regions.map(r => r.id)).size !== regions.length) throw Error('多边形区域 id 重复。');

  const point = landscape.visualPoint;
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
      point.x < 0 || point.x >= landscape.width || point.y < 0 || point.y >= landscape.height) {
    throw Error('主视觉点需为旧横版内的有效像素坐标。');
  }
  const target = job.target;
  if (!target || !Number.isFinite(target.x) || !Number.isFinite(target.y) ||
      target.x < 0 || target.x >= canvas.width || target.y < 0 || target.y >= canvas.height) {
    throw Error('主视觉点的竖版目标需按整张竖版像素定位且落在成品内。');
  }
  const oldView = landscape.view;
  if (!oldView || !Number.isFinite(oldView.yaw) || !Number.isFinite(oldView.pitch) || !Number.isFinite(oldView.horizontalFov)) {
    throw Error('旧横版缺少可复算的取景（yaw/pitch/horizontalFov）。');
  }
  if (oldView.horizontalFov < 20 || oldView.horizontalFov > 170) throw Error('旧横版水平视场无效。');
  const oldVerticalFov = 2 * Math.atan(Math.tan(oldView.horizontalFov * Math.PI / 360) * landscape.height / landscape.width) * 180 / Math.PI;

  return {
    portrait: {...canvas},
    sheets,
    landscape: {
      width: landscape.width,
      height: landscape.height,
      regions,
      visualPoint: {x: point.x, y: point.y},
      view: {yaw: oldView.yaw, pitch: oldView.pitch, horizontalFov: oldView.horizontalFov},
      verticalFov: oldVerticalFov,
      frameUp: landscape.frameUp ? landscape.frameUp.slice() : [0, 1, 0],
      sampling: landscape.sampling ?? 'bilinear',
    },
    target: {x: target.x, y: target.y},
    sampling: job.sampling ?? landscape.sampling ?? 'bilinear',
  };
}

function normalizeRegion(region, index, landscape) {
  const id = region.id ?? `region-${index + 1}`;
  if (!Array.isArray(region.polygon) || region.polygon.length < 3) throw Error(`区域 ${id} 至少需要三个顶点。`);
  const polygon = region.polygon.map(p => {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) throw Error(`区域 ${id} 顶点坐标无效。`);
    if (p.x < 0 || p.x >= landscape.width || p.y < 0 || p.y >= landscape.height) {
      throw Error(`区域 ${id} 顶点落在旧横版之外。`);
    }
    return {x: p.x, y: p.y};
  });
  const inset = Number.isFinite(region.inset) ? region.inset : (region.insetPixels ?? 0);
  if (!Number.isInteger(inset) || inset < 0 || inset * 2 >= Math.min(landscape.width, landscape.height)) {
    throw Error(`区域 ${id} 的照片内最小边距 inset 无效。`);
  }
  return {id, polygon, inset};
}
