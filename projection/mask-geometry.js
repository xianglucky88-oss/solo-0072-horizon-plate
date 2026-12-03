import {dot, cross, unit, norm} from './vector.js';
import {toRay} from './sphere.js';

export const MASK_EPS = 1e-9;
export const ARC_EPS = 1e-8;

const FALLBACK_WAYPOINTS = [
  [0, 0, 1], [0, 1, 0], [1, 0, 0], [0, -1, 0]
].map(unit);

export function uvRay(point) {
  if (!Array.isArray(point) || point.length !== 2 ||
      !point.every(Number.isFinite) || point[0] < 0 || point[0] > 1 ||
      point[1] < 0 || point[1] > 1) {
    throw Error('遮挡轮廓坐标必须是 [u,v]，且位于 0–1 范围内。');
  }
  return toRay(point[0], point[1]);
}

export function arcAngle(a, b) {
  return Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
}

export function arcPoint(a, b, t) {
  const theta = arcAngle(a, b);
  if (theta < 1e-12) return [...a];
  const s = Math.sin(theta);
  return unit([0, 1, 2].map(i =>
    a[i] * Math.sin((1 - t) * theta) / s +
    b[i] * Math.sin(t * theta) / s));
}

export function arcMidpoint(a, b) {
  return arcPoint(a, b, .5);
}

export function onMinorArc(a, b, p, eps = ARC_EPS) {
  const theta = arcAngle(a, b);
  if (theta >= Math.PI - 1e-10) return false;
  const ap = arcAngle(a, p);
  const pb = arcAngle(p, b);
  return ap <= theta + eps && pb <= theta + eps &&
    Math.abs(ap + pb - theta) <= eps * Math.max(1, theta);
}

function normalizePlane(n) {
  const length = norm(n);
  return length < 1e-14 ? null : n.map(x => x / length);
}

function uniquePoints(points) {
  const out = [];
  for (const p of points) {
    if (!out.some(q => norm(p.map((x, i) => x - q[i])) < 1e-7)) out.push(p);
  }
  return out;
}

// Intersections of two minor great-circle arcs. Endpoint contacts are included:
// a hole edge touching the outer boundary invalidates a handoff record.
export function arcIntersections(edgeA, edgeB) {
  const [a, b] = edgeA;
  const [c, d] = edgeB;
  const n1 = normalizePlane(cross(a, b));
  const n2 = normalizePlane(cross(c, d));
  if (!n1 || !n2) return [];
  if (Math.abs(dot(n1, n2)) > 1 - 1e-10) {
    const hits = [];
    for (const p of [a, b]) if (onMinorArc(c, d, p)) hits.push(p);
    for (const p of [c, d]) if (onMinorArc(a, b, p)) hits.push(p);
    const m1 = arcMidpoint(a, b);
    const m2 = arcMidpoint(c, d);
    if (onMinorArc(c, d, m1)) hits.push(m1);
    if (onMinorArc(a, b, m2)) hits.push(m2);
    return uniquePoints(hits);
  }
  const line = normalizePlane(cross(n1, n2));
  if (!line) return [];
  const hits = [];
  for (const p of [line, line.map(x => -x)]) {
    if (onMinorArc(a, b, p) && onMinorArc(c, d, p)) hits.push(p);
  }
  return uniquePoints(hits);
}

export function loopEdges(points) {
  const rays = points.map(uvRay);
  return rays.map((a, i) => [a, rays[(i + 1) % rays.length]]);
}

export function validateLoop(points, label) {
  if (!Array.isArray(points) || points.length < 3) {
    throw Error(`${label}至少需要三个轮廓点。`);
  }
  const rays = points.map(uvRay);
  for (let i = 0; i < rays.length; i++) {
    const theta = arcAngle(rays[i], rays[(i + 1) % rays.length]);
    if (theta < 1e-10) throw Error(`${label}存在重合的相邻轮廓点。`);
    if (theta >= Math.PI - 1e-10) {
      throw Error(`${label}存在互为对跖点的边，球面短弧不唯一。`);
    }
  }
  const edges = loopEdges(points);
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const adjacent = j === i + 1 || (i === 0 && j === edges.length - 1);
      if (!adjacent && arcIntersections(edges[i], edges[j]).length) {
        throw Error(`${label}轮廓自交，不能签出公开成片。`);
      }
    }
  }
  return rays;
}

export function validateMaskGeometry(mask) {
  if (!mask || typeof mask !== 'object') throw Error('缺少遮挡边界记录。');
  if (!Array.isArray(mask.color) || mask.color.length !== 3 ||
      !mask.color.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) {
    throw Error('遮挡色必须是三个 0–255 的整数 RGB 分量。');
  }
  uvRay(mask.confirm);
  if (!Array.isArray(mask.outer)) throw Error('遮挡记录缺少外圈轮廓。');
  validateLoop(mask.outer, '外圈');
  const holes = Array.isArray(mask.holes) ? mask.holes : [];
  holes.forEach((hole, index) => validateLoop(hole, `第 ${index + 1} 个孔`));

  const outerEdges = loopEdges(mask.outer);
  holes.forEach((hole, h) => {
    for (const oe of outerEdges) {
      for (const he of loopEdges(hole)) {
        if (arcIntersections(oe, he).length) {
          throw Error(`第 ${h + 1} 个孔的边擦到外圈，不能签出公开成片。`);
        }
      }
    }
  });

  const confirm = uvRay(mask.confirm);
  const allEdges = [outerEdges, ...holes.map(loopEdges)].flat();
  if (allEdges.some(e => onMinorArc(e[0], e[1], confirm, 1e-7))) {
    throw Error('遮区确认点不能落在轮廓边上。');
  }
  return {confirm};
}

export function compileMask(mask) {
  validateMaskGeometry(mask);
  const loops = [mask.outer, ...(Array.isArray(mask.holes) ? mask.holes : [])]
    .map(points => ({points, edges: loopEdges(points)}));
  return {mask, confirm: uvRay(mask.confirm), loops};
}

function pathSegments(from, to) {
  const theta = arcAngle(from, to);
  if (theta < 1e-10) return [];
  if (theta < Math.PI - 1e-10) return [[from, to]];
  // Antipodal query/seed endpoints have no unique shortest route. Use a
  // deterministic generic bent path instead.
  const waypoint = unit([from[0] + .37, from[1] + .19, from[2] - .23]);
  return [[from, waypoint], [waypoint, to]];
}

function crossingCountForPath(from, to, edges) {
  const segments = pathSegments(from, to);
  let count = 0;
  const seen = new Set();
  for (const [a, b] of segments) {
    for (const edge of edges) {
      for (const p of arcIntersections([a, b], edge)) {
        const key = p.map(n => n.toFixed(8)).join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        const atVertex = edge[0].some((n, i) => Math.abs(n - p[i]) < 1e-7) ||
                         edge[1].some((n, i) => Math.abs(n - p[i]) < 1e-7);
        if (atVertex) return {degenerate: true, count};
        count++;
      }
    }
  }
  return {degenerate: false, count};
}

function crossingCountVia(a, waypoint, b, edges) {
  const r1 = crossingCountForPath(a, waypoint, edges);
  const r2 = crossingCountForPath(waypoint, b, edges);
  if (r1.degenerate || r2.degenerate) return {degenerate: true, count: 0};
  return {degenerate: false, count: r1.count + r2.count};
}

function denseParitySameSide(confirm, point, edges) {
  let crossings = 0;
  const steps = 96;
  let previous = confirm;
  for (let i = 1; i <= steps; i++) {
    const current = arcPoint(confirm, point, i / steps);
    const result = crossingCountForPath(previous, current, edges);
    if (!result.degenerate) crossings += result.count;
    previous = current;
  }
  return crossings % 2 === 0;
}

export function sameSideAsConfirm(confirm, point, edges) {
  const direct = crossingCountForPath(confirm, point, edges);
  if (!direct.degenerate) return direct.count % 2 === 0;
  for (const waypoint of FALLBACK_WAYPOINTS) {
    const result = crossingCountVia(confirm, waypoint, point, edges);
    if (!result.degenerate) return result.count % 2 === 0;
  }
  return denseParitySameSide(confirm, point, edges);
}

export function rayIsMasked(ray, compiled) {
  for (const loop of compiled.loops) {
    if (loop.edges.some(e => onMinorArc(e[0], e[1], ray, 1e-7))) return true;
    if (!sameSideAsConfirm(compiled.confirm, ray, loop.edges)) return false;
  }
  return true;
}

export function pointIsMaskedUV(u, v, compiled) {
  return rayIsMasked(toRay(u, v), compiled);
}
