import {arcPoint, uvRay} from '../projection/mask-geometry.js';
import {toUV} from '../projection/sphere.js';

function traceSphericalSegment(ctx, aRay, bRay, canvas) {
  const samples = 32;
  ctx.beginPath();
  let pen = false;
  let previousU = null;
  for (let i = 0; i <= samples; i++) {
    const ray = arcPoint(aRay, bRay, i / samples);
    const [u, v] = toUV(ray);
    const x = u * canvas.width;
    const y = v * canvas.height;
    const crossesSeam = previousU !== null && Math.abs(u - previousU) > .5;
    if (!pen || crossesSeam) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
    pen = true;
    previousU = u;
  }
  ctx.stroke();
}

function drawLoop(ctx, points, style, closed = true) {
  if (!points || points.length < 2) return;
  ctx.save();
  ctx.strokeStyle = style.color;
  ctx.lineWidth = style.width ?? 2.5;
  ctx.setLineDash(style.dash ?? []);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const edgeCount = closed ? points.length : points.length - 1;
  for (let i = 0; i < edgeCount; i++) {
    const a = uvRay(points[i]);
    const b = uvRay(points[(i + 1) % points.length]);
    traceSphericalSegment(ctx, a, b, ctx.canvas);
  }
  ctx.restore();
  if (style.vertices !== false) {
    ctx.save();
    ctx.fillStyle = style.color;
    for (const [u, v] of points) {
      ctx.beginPath();
      ctx.arc(u * ctx.canvas.width, v * ctx.canvas.height, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawConfirm(ctx, confirm, label = '遮区侧确认点') {
  if (!confirm) return;
  const x = confirm[0] * ctx.canvas.width;
  const y = confirm[1] * ctx.canvas.height;
  ctx.save();
  ctx.strokeStyle = '#4ade80';
  ctx.fillStyle = 'rgba(74,222,128,.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - 12, y); ctx.lineTo(x - 4, y);
  ctx.moveTo(x + 4, y); ctx.lineTo(x + 12, y);
  ctx.moveTo(x, y - 12); ctx.lineTo(x, y - 4);
  ctx.moveTo(x, y + 4); ctx.lineTo(x, y + 12);
  ctx.stroke();
  ctx.font = '12px system-ui, sans-serif';
  ctx.fillStyle = '#86efac';
  ctx.fillText(label, Math.min(x + 12, ctx.canvas.width - 92), Math.max(14, y - 10));
  ctx.restore();
}

export function drawMaskOverlay(canvas, draft, sessionMask = null) {
  const ctx = canvas.getContext('2d');
  if (sessionMask) {
    drawLoop(ctx, sessionMask.outer, {color: '#67e8f9', width: 3});
    for (const hole of sessionMask.holes || []) {
      drawLoop(ctx, hole, {color: '#fb923c', width: 2.5});
    }
    drawConfirm(ctx, sessionMask.confirm, '已签出确认点');
    return;
  }
  if (!draft) return;
  drawLoop(ctx, draft.outer, {color: '#67e8f9', width: 3});
  for (const hole of draft.holes) {
    drawLoop(ctx, hole, {color: '#fb923c', width: 2.5});
  }
  if (draft.active?.points?.length) {
    drawLoop(ctx, draft.active.points, {
      color: '#ffd071', width: 2.5, dash: [7, 5], vertices: true
    }, false);
  }
  drawConfirm(ctx, draft.confirm);
}
