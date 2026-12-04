// 经纬图网格几何：所有坐标都以“纹素中心为整数”的网格坐标表示。
// 列轴（经度）环绕：列号对 width 取模；行轴不环绕，采样时按既有规则钳制。
// 零经线即等距柱状图的左右接缝（归一化 u=0/1，网格边坐标 at=width-0.5 ≡ -0.5）。
import {mod} from '../angle.js';

export const EPS = 1e-12;
export const texelKey = (col, row) => `${col},${row}`;

// 归一化 UV（与 projection/bilinear.js 的映射一致）-> 连续网格坐标
export function uvToGrid(u, v, width, height) {
  return {gx: u * width - 0.5, gy: v * height - 0.5};
}
export function gridToUV(gx, gy, width, height) {
  return {u: (gx + 0.5) / width, v: (gy + 0.5) / height};
}

export function wrapColumn(col, width) {
  return mod(col, width);
}
export function clampRow(row, height) {
  return Math.min(height - 1, Math.max(0, row));
}

// 编号纹素区的列展开：columns=[a,b]（含端点）；wrap=true 或 a>b 时跨零经线。
export function regionColumns(region, width) {
  const [a, b] = region.columns;
  if (!Number.isInteger(a) || !Number.isInteger(b)) throw Error(`编号区 ${region.id} 的列范围无效。`);
  const wraps = region.wrap === true || a > b;
  if (!wraps) {
    if (a < 0 || b >= width || a > b) throw Error(`编号区 ${region.id} 的列范围超出网格。`);
    return Array.from({length: b - a + 1}, (_, k) => a + k);
  }
  const out = [];
  for (let c = Math.max(0, a); c < width; c++) out.push(c);
  for (let c = 0; c <= Math.min(width - 1, b); c++) out.push(c);
  return out;
}

export function regionRows(region, height) {
  const [a, b] = region.rows;
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b >= height || a > b)
    throw Error(`编号区 ${region.id} 的行范围无效。`);
  return Array.from({length: b - a + 1}, (_, k) => a + k);
}

// 展开为实际纹素 [col,row] 列表（跨接缝时列去重由调用方按集合处理）
export function regionTexels(region, width, height) {
  const cols = regionColumns(region, width);
  const rows = regionRows(region, height);
  const out = [];
  for (const r of rows) for (const c of cols) out.push([c, r]);
  return out;
}

export function regionContains(region, col, row, width, height) {
  if (row < region.rows[0] || row > region.rows[1]) return false;
  const [a, b] = region.columns;
  const wraps = region.wrap === true || a > b;
  if (!wraps) return col >= a && col <= b;
  return col >= a || col <= b;
}

// 边的规范键：纵向边（列间，沿经度方向延伸）按列轴取模；横向边按行坐标。
export function edgeKey(axis, at, width, height) {
  return axis === 'v' ? `v:${mod(at, width)}` : `h:${at}`;
}

function cornerIndex(source, col, row) {
  return 4 * (clampRow(row, source.height) * source.width + wrapColumn(col, source.width));
}

// 与 bilinear.js 完全一致的四角/权重/接缝环绕计算，额外保留审计所需的边信息。
export function bilinearFootprint(u, v, source) {
  const {width, height} = source;
  const {gx: x, gy: y} = uvToGrid(u, v, width, height);
  const i = Math.floor(x);
  const j = Math.floor(y);
  const dx = x - i;
  const dy = y - j;
  const raw = [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]];
  const weights = [(1 - dx) * (1 - dy), dx * (1 - dy), (1 - dx) * dy, dx * dy];
  const corners = raw.map(([rc, rr], k) => {
    const col = wrapColumn(rc, width);
    const row = clampRow(rr, height);
    return {
      key: texelKey(col, row), col, row, rawCol: rc, rawRow: rr,
      weight: weights[k], index: cornerIndex(source, rc, rr),
    };
  });
  const vertical = {
    axis: 'v', rawAt: i + 0.5, at: mod(i + 0.5, width),
    key: edgeKey('v', i + 0.5, width, height),
    between: [wrapColumn(i, width), wrapColumn(i + 1, width)],
    active: dx > EPS && 1 - dx > EPS,
  };
  const horizontal = {
    axis: 'h', rawAt: j + 0.5, at: j + 0.5,
    key: edgeKey('h', j + 0.5, width, height),
    between: [clampRow(j, height), clampRow(j + 1, height)],
    active: dy > EPS && 1 - dy > EPS,
  };
  return {kind: 'bilinear', u, v, x, y, i, j, dx, dy, corners, edges: [vertical, horizontal]};
}

// nearest.js 的单点落点
export function nearestFootprint(u, v, source) {
  const col = wrapColumn(Math.floor(u * source.width), source.width);
  const row = clampRow(Math.floor(v * source.height), source.height);
  return {
    kind: 'nearest', u, v,
    corners: [{key: texelKey(col, row), col, row, weight: 1, index: 4 * (row * source.width + col)}],
    edges: [],
  };
}

export function footprintFor(sampling, u, v, source) {
  return sampling === 'nearest' ? nearestFootprint(u, v, source) : bilinearFootprint(u, v, source);
}

export function weightedCorners(fp) {
  return fp.corners.filter(c => c.weight > EPS);
}
