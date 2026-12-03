import {lookup} from './lookup.js';
import {bilinear} from './bilinear.js';
import {nearest} from './nearest.js';
import {compileMask} from './mask-geometry.js';
import {maskCoverage} from './mask-coverage.js';

const WEIGHT_EPS = 1e-12;

function clampOutputCoordinate(value, size) {
  return Math.max(0, Math.min(size - 1, Math.floor(value)));
}

function gridTexelId(source, column, row) {
  const wrappedColumn = ((column % source.width) + source.width) % source.width;
  const clampedRow = Math.max(0, Math.min(source.height - 1, row));
  return clampedRow * source.width + wrappedColumn;
}

// Reproduces exactly the tap set and weights used by nearest/bilinear imaging.
// A covered texel matters only when it is an actual nonzero sampling
// contribution; zero-weight corners at an exact interpolation boundary do not.
export function classifyOutputPixel(source, plan, coverage, x, y) {
  const {width: outputWidth, height: outputHeight} = plan.cam.settings;
  const px = clampOutputCoordinate(x, outputWidth);
  const py = clampOutputCoordinate(y, outputHeight);
  const [u, v] = lookup(plan, px, py);
  const {width: sourceWidth, height: sourceHeight} = source;

  if (plan.sampling === 'nearest') {
    const column = Math.floor(u * sourceWidth);
    const row = Math.floor(v * sourceHeight);
    const id = gridTexelId(source, column, row);
    return {
      x: px, y: py, u, v,
      taps: [{id, weight: 1}],
      covered: coverage.covered[id] === 1
    };
  }

  const fx = u * sourceWidth - .5;
  const fy = v * sourceHeight - .5;
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  const dx = fx - i;
  const dy = fy - j;
  const coordinates = [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]];
  const weights = [(1 - dx) * (1 - dy), dx * (1 - dy), (1 - dx) * dy, dx * dy];
  const taps = coordinates.map(([column, row], index) => ({
    id: gridTexelId(source, column, row),
    weight: weights[index]
  }));
  const covered = taps.some(tap => tap.weight > WEIGHT_EPS && coverage.covered[tap.id] === 1);
  return {x: px, y: py, u, v, taps, covered};
}

export function projectPublic(source, plan, maskOrCompiled, existingCoverage) {
  const compiled = maskOrCompiled?.loops ? maskOrCompiled : compileMask(maskOrCompiled);
  const coverage = existingCoverage || maskCoverage(source, compiled);
  const {width, height} = plan.cam.settings;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const [red, green, blue] = compiled.mask.color;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = 4 * (y * width + x);
      const decision = classifyOutputPixel(source, plan, coverage, x, y);
      if (decision.covered) {
        pixels[offset] = red;
        pixels[offset + 1] = green;
        pixels[offset + 2] = blue;
        pixels[offset + 3] = 255;
      } else if (plan.sampling === 'nearest') {
        nearest(source, decision.u, decision.v, pixels, offset);
      } else {
        bilinear(source, decision.u, decision.v, pixels, offset);
      }
    }
  }

  return {width, height, pixels, coverage, mask: compiled.mask};
}
