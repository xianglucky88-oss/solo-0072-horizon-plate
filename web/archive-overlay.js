// 档案相关画布叠加：源图上的编号区/档案边/点查纹素高亮，以及成片的四类分类着色。
import {STATUS_META} from '../projection/archive/decision.js';
import {regionColumns} from '../projection/archive/geometry.js';

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// 网格坐标（纹素中心为整数）-> 画布像素坐标（纹素单元 [c,c+1]），整体 +0.5。
const X = gx => gx + 0.5;
const Y = gy => gy + 0.5;
// 纵向边规范坐标 at（纹素中心边界）-> 画布边界 x（接缝模回 0）。
const edgeCanvasX = (at, width) => ((at + 0.5) % width + width) % width;

function drawRegion(ctx, region, width, height, style) {
  const cols = regionColumns(region, width);
  const [r0, r1] = region.rows;
  const segments = [];
  for (const c of cols) {
    const last = segments[segments.length - 1];
    if (last && last[1] + 1 === c) last[1] = c;
    else segments.push([c, c]);
  }
  const color = region.status === 'exposed' ? '#54e08a' : '#ff6b57';
  ctx.save();
  ctx.fillStyle = color + (style.trial ? '1f' : '2e');
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.setLineDash(style.trial ? [5, 3] : []);
  for (const [c0, c1] of segments) {
    ctx.fillRect(c0, r0, c1 - c0 + 1, r1 - r0 + 1);
    ctx.strokeRect(c0 + 0.5, r0 + 0.5, c1 - c0, r1 - r0);
  }
  ctx.setLineDash([]);
  const label = `${region.id}·${region.status === 'exposed' ? '曝' : '缺'}${region.trial ? '·试' : ''}`;
  const first = segments[0] ?? [0, 0];
  ctx.font = '11px system-ui,sans-serif';
  const tw = ctx.measureText(label).width;
  const lx = Math.max(2, first[0]);
  const ly = Math.max(12, r0 + 11);
  ctx.fillStyle = 'rgba(10,22,30,.82)';
  ctx.fillRect(lx - 2, ly - 10, tw + 6, 14);
  ctx.fillStyle = color;
  ctx.fillText(label, lx + 1, ly);
  ctx.restore();
}

export function drawSourceArchiveOverlay(canvas, studio) {
  const ctx = canvas.getContext('2d');
  const {width, height} = studio.archive;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  ctx.clearRect(0, 0, width, height);
  if (!studio.edgeOverlay) return;

  // 扫描带行条（取甲版本的带几何即可，两版本带位置一致）
  const vA = studio.archive.versions[0];
  for (const band of vA.bands) {
    const [r0, r1] = band.rows;
    ctx.fillStyle = 'rgba(126,196,255,.055)';
    ctx.fillRect(0, r0, width, r1 - r0 + 1);
    ctx.fillStyle = 'rgba(190,225,255,.55)';
    ctx.font = '12px system-ui,sans-serif';
    ctx.fillText(band.id, 8, r0 + 14);
  }

  // 正式确认区 + 点查试验确认区
  for (const region of studio.evidence) drawRegion(ctx, region, width, height, {trial: false});
  const trialRegions = studio.probe?.trialExtras ?? [];
  for (const region of trialRegions) drawRegion(ctx, region, width, height, {trial: true});

  // 全部候选停扫/起止边（去重），画在所属带的行范围内
  const edgeSeen = new Set();
  for (const version of studio.archive.versions) {
    for (const band of version.bands) {
      for (const record of band.records) {
        for (const edge of record.barriers ?? []) {
          if (edge.axis === 'h') continue;
          const key = `${edge.at}`;
          if (edgeSeen.has(key)) continue;
          edgeSeen.add(key);
          const x = edgeCanvasX(edge.at, width);
          const [r0, r1] = band.rows;
          ctx.save();
          ctx.strokeStyle = 'rgba(255,96,205,.75)';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([7, 4]);
          ctx.beginPath();
          ctx.moveTo(x + 0.5, r0);
          ctx.lineTo(x + 0.5, r1 + 1);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(255,150,225,.9)';
          ctx.font = '10px system-ui,sans-serif';
          ctx.fillText(record.id, x + 3 > width - 90 ? x - 78 : x + 3, r0 + 12);
          ctx.restore();
        }
      }
    }
  }

  // 当前点查：参与纹素高亮 + 越过边加粗 + 落点标记
  const probe = studio.probe;
  if (probe) {
    const a = probe.baseline;
    ctx.save();
    for (const corner of a.cornerAudits) {
      ctx.fillStyle = 'rgba(255,208,113,.30)';
      ctx.fillRect(corner.col, corner.row, 1, 1);
      ctx.strokeStyle = '#ffd071';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(corner.col + 0.5, corner.row + 0.5, 1, 1);
    }
    for (const edge of a.edgeAudits) {
      const x = edgeCanvasX(edge.edge.at, width);
      ctx.strokeStyle = '#ff3b30';
      ctx.lineWidth = 3;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, height);
      ctx.stroke();
    }
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#10202b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(X(a.grid.gx), Y(a.grid.gy), 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

// 成片分类着色：把 classes 映射为半透明类别色，OK 像素保持透明（露出下方真实成片）。
export function drawOutputClassOverlay(canvas, plate, enabled) {
  if (!plate || !plate.classes) {
    canvas.width = 0;
    canvas.height = 0;
    return;
  }
  if (canvas.width !== plate.width) canvas.width = plate.width;
  if (canvas.height !== plate.height) canvas.height = plate.height;
  const ctx = canvas.getContext('2d');
  if (!enabled) {
    ctx.clearRect(0, 0, plate.width, plate.height);
    return;
  }
  const img = ctx.createImageData(plate.width, plate.height);
  const codes = [
    null,
    STATUS_META['shot-transparent'].color,
    STATUS_META['confirmed-missing'].color,
    STATUS_META['disagreement'].color,
    STATUS_META['exposed-no-borrow'].color,
    STATUS_META.unexposed.color,
    STATUS_META.contradiction.color,
  ];
  for (let i = 0; i < plate.classes.length; i++) {
    const code = plate.classes[i];
    const o = i * 4;
    if (code === 0 || !codes[code]) {
      img.data[o + 3] = 0;
      continue;
    }
    const [r, g, b] = hexRgb(codes[code]);
    img.data[o] = r;
    img.data[o + 1] = g;
    img.data[o + 2] = b;
    img.data[o + 3] = 128;
  }
  ctx.putImageData(img, 0, 0);
}
