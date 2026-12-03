import {arcAngle, arcPoint, compileMask, pointIsMaskedUV} from './mask-geometry.js';
import {toUV} from './sphere.js';

export function texelIdAtUV(source, u, v) {
  const x = Math.floor(u * source.width);
  const y = Math.floor(v * source.height);
  const column = ((x % source.width) + source.width) % source.width;
  const row = Math.max(0, Math.min(source.height - 1, y));
  return row * source.width + column;
}

function markUV(covered, source, u, v) {
  covered[texelIdAtUV(source, u, v)] = 1;
}

// A source texel is a covered texel when the signed spherical mask region
// touches its cell. Centers classify interior cells; dense geodesic raster
// marks every cell reached by a short-arc boundary.
export function maskCoverage(source, maskOrCompiled) {
  const compiled = maskOrCompiled?.loops ? maskOrCompiled : compileMask(maskOrCompiled);
  const {width, height} = source;
  const covered = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    const v = (y + .5) / height;
    for (let x = 0; x < width; x++) {
      const u = (x + .5) / width;
      if (pointIsMaskedUV(u, v, compiled)) covered[y * width + x] = 1;
    }
  }

  const texelAngularSize = Math.min((2 * Math.PI) / width, Math.PI / height);
  for (const loop of compiled.loops) {
    for (const [a, b] of loop.edges) {
      const theta = arcAngle(a, b);
      const steps = Math.max(1, Math.ceil(theta / (texelAngularSize * .16)));
      let previousUV = null;
      for (let i = 0; i <= steps; i++) {
        const ray = arcPoint(a, b, i / steps);
        const uv = toUV(ray);
        markUV(covered, source, uv[0], uv[1]);
        if (previousUV && Math.abs(uv[0] - previousUV[0]) < .5 &&
            Math.abs(uv[1] - previousUV[1]) < .5) {
          const du = uv[0] - previousUV[0];
          const dv = uv[1] - previousUV[1];
          const pieces = Math.max(1, Math.ceil(Math.max(Math.abs(du) * width, Math.abs(dv) * height) * 4));
          for (let k = 1; k < pieces; k++) {
            const t = k / pieces;
            markUV(covered, source, previousUV[0] + du * t, previousUV[1] + dv * t);
          }
        }
        previousUV = uv;
      }
    }
  }

  return {width, height, covered, count: covered.reduce((n, value) => n + value, 0)};
}

export function isCoveredTexel(coverage, texelId) {
  return Boolean(coverage.covered[texelId]);
}
