// 全景叠加层：可信地平大圆、候选大圆、地平点、带上下方向的竖直参照、
// 当前照片中心对应的原图位置，以及竖直参照放置中的待定点。

import {horizonV} from '../projection/horizon-line.js';

const COLOR = {
  horizon: '#ffd071',
  adopt: '#7ee0c3',
  reject: '#ef7a72',
  invalid: '#8a9aa3',
  pending: '#9fd8ff',
  center: '#eaf6ff',
  candidate: '#6fd3ff',
  text: '#f4f0e7',
};

function drawHorizonLine(ctx, canvas, up, color, dash = [], width = 2) {
  if (!up) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.beginPath();
  for (let x = 0; x <= canvas.width; x++) {
    const y = horizonV(up, x / canvas.width) * canvas.height;
    if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawHorizonMark(ctx, x, y, status) {
  const r = 5;
  ctx.save();
  ctx.lineWidth = 2;
  if (status === 'rejected') {
    ctx.strokeStyle = COLOR.reject;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 3.4, y - 3.4); ctx.lineTo(x + 3.4, y + 3.4);
    ctx.moveTo(x + 3.4, y - 3.4); ctx.lineTo(x - 3.4, y + 3.4);
    ctx.stroke();
  } else if (status === 'adopted') {
    ctx.fillStyle = 'rgba(126,224,195,.28)';
    ctx.strokeStyle = COLOR.adopt;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  } else {
    ctx.strokeStyle = COLOR.horizon;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}

function drawTopEndpoint(ctx, x, y, color) {
  // 上端：实心圆点 + 朝上三角。
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = '#10202b';
  ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.arc(x, y, 5.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x, y - 10); ctx.lineTo(x - 4.4, y - 4.6); ctx.lineTo(x + 4.4, y - 4.6);
  ctx.closePath();
  ctx.fillStyle = color; ctx.fill();
  ctx.restore();
}

function drawBottomEndpoint(ctx, x, y, color) {
  // 下端：空心方块。
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.strokeRect(x - 4.6, y - 4.6, 9.2, 9.2);
  ctx.restore();
}

function drawCenterCross(ctx, x, y) {
  ctx.save();
  ctx.strokeStyle = COLOR.center;
  ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - 11, y); ctx.lineTo(x - 4, y);
  ctx.moveTo(x + 4, y); ctx.lineTo(x + 11, y);
  ctx.moveTo(x, y - 11); ctx.lineTo(x, y - 4);
  ctx.moveTo(x, y + 4); ctx.lineTo(x, y + 11);
  ctx.stroke();
  ctx.fillStyle = COLOR.center;
  ctx.font = '12px system-ui, sans-serif';
  ctx.fillText('中心', x + 10, y - 9);
  ctx.restore();
}

// view: { up, candidateUp, verdictStatus, horizons:[{u,v,status}],
//        verticals:[{id,top:{u,v},bottom:{u,v},status,invalid}],
//        pending:{role,point:[u,v]}|null, centerUV:[u,v]|null }
export function drawOverlay(canvas, view = {}) {
  const ctx = canvas.getContext('2d');
  const {width, height} = canvas;
  ctx.clearRect(0, 0, width, height);

  // 候选（未应用）大圆用青色虚线，便于在保留旧校平时对照。
  if (view.candidateUp && view.verdictStatus === 'hold')
    drawHorizonLine(ctx, canvas, view.candidateUp, COLOR.candidate, [7, 5], 1.6);

  if (view.up) drawHorizonLine(ctx, canvas, view.up, COLOR.horizon, [], 2);

  // 当前照片中心对应的原图位置。
  if (view.centerUV) drawCenterCross(ctx, view.centerUV[0] * width, view.centerUV[1] * height);

  for (const v of view.verticals ?? []) {
    const tx = v.top.u * width, ty = v.top.v * height;
    const bx = v.bottom.u * width, by = v.bottom.v * height;
    const color = v.invalid ? COLOR.invalid :
      v.status === 'adopted' ? COLOR.adopt :
      v.status === 'rejected' ? COLOR.reject : COLOR.pending;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = v.invalid ? 1.4 : 2.2;
    if (v.invalid) ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(bx, by); ctx.stroke();
    ctx.setLineDash([]);
    if (v.invalid) {
      ctx.strokeStyle = COLOR.invalid; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(tx, ty, 5, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(bx, by, 5, 0, Math.PI * 2); ctx.stroke();
    } else {
      drawTopEndpoint(ctx, tx, ty, color);
      drawBottomEndpoint(ctx, bx, by, color);
    }
    ctx.fillStyle = color;
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.fillText(v.id, (tx + bx) / 2 + 6, (ty + by) / 2 - 6);
    ctx.restore();
  }

  for (const h of view.horizons ?? []) {
    drawHorizonMark(ctx, h.u * width, h.v * height, h.status);
  }

  if (view.pending) {
    const [u, v] = view.pending.point;
    const x = u * width, y = v * height;
    ctx.save();
    ctx.strokeStyle = COLOR.pending;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = COLOR.pending;
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText(view.pending.role === 'top' ? '上端(朝上)' : '下端', x + 10, y - 10);
    ctx.restore();
  }
}

// 兼容旧调用签名 overlay(canvas, points, up)。
export function overlay(canvas, points = [], up = null) {
  drawOverlay(canvas, {
    up,
    horizons: (points ?? []).map(p => ({u: p[0], v: p[1], status: 'graded'})),
    verticals: [],
  });
}
