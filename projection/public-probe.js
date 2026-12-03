import {describe} from './describe.js';
import {classifyOutputPixel} from './public-render.js';

// Librarian-facing point query. Covered hits intentionally contain only the
// cover state and the position in the handed-over public frame. They never
// return ray direction, source texel coordinates, UVs, angles, or source
// colors. Clear pixels may be traced back to the original source.
export function publicDescribe(plan, source, coverage, x, y) {
  const decision = classifyOutputPixel(source, plan, coverage, x, y);
  if (decision.covered) {
    return {
      kind: 'covered',
      covered: true,
      x: decision.x,
      y: decision.y,
      width: plan.cam.settings.width,
      height: plan.cam.settings.height
    };
  }
  return {
    kind: 'clear',
    covered: false,
    ...describe(plan, source, decision.x, decision.y)
  };
}

export function formatPublicProbe(result) {
  if (result.kind === 'covered') {
    return `遮盖点 · 成片位置 (${result.x}, ${result.y})`;
  }
  return `源列 ${result.column} · 源行 ${result.row} · 经度 ${result.longitude.toFixed(2)}° · 纬度 ${result.latitude.toFixed(2)}°`;
}
