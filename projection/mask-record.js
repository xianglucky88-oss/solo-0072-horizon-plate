import {compileMask, validateMaskGeometry} from './mask-geometry.js';

export const PUBLIC_RECORD_FORMAT = 'horizon-plate-public-record';
export const PUBLIC_RECORD_VERSION = 2;

export function hexToRgb(hex) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!match) throw Error('遮挡色无效。');
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function rgbToHex(color) {
  return '#' + color.map(n => Math.max(0, Math.min(255, Math.round(n)))
    .toString(16).padStart(2, '0')).join('');
}

function clonePoint(point, label) {
  if (!Array.isArray(point) || point.length !== 2 ||
      !point.every(n => Number.isFinite(n) && n >= 0 && n <= 1)) {
    throw Error(`${label}必须是 0–1 范围内的 [u,v]。`);
  }
  return [point[0], point[1]];
}

function cloneLoop(loop, label) {
  if (!Array.isArray(loop)) throw Error(`${label}必须是点数组。`);
  return loop.map((point, index) => clonePoint(point, `${label}第 ${index + 1} 点`));
}

// Accepts the canonical handoff shape and a few convenient aliases used by the
// editor. Geometry validation is the single gate for signed-out boundaries.
export function normalizeMask(input) {
  if (!input || typeof input !== 'object') throw Error('缺少遮挡边界。');
  const color = Array.isArray(input.color)
    ? input.color
    : hexToRgb(input.color ?? input.colorHex);
  const confirm = input.confirm ?? input.confirmPoint ?? input.seed;
  const outer = input.outer ?? input.outerLoop ?? input.outline ??
    (Array.isArray(input.contours) ? input.contours[0] : null);
  const holes = input.holes ?? input.holeLoops ??
    (Array.isArray(input.contours) ? input.contours.slice(1) : []);
  const mask = {
    color: color.map(n => Math.round(Number(n))),
    confirm: clonePoint(confirm, '遮区确认点'),
    outer: cloneLoop(outer, '外圈'),
    holes: Array.isArray(holes) ? holes.map((loop, i) => cloneLoop(loop, `第 ${i + 1} 个孔`)) : []
  };
  validateMaskGeometry(mask);
  return mask;
}

// Synchronous fingerprint over decoded RGBA bytes. It is intentionally simple
// and deterministic for handoff checks; SHA-256 is also stored when the
// runtime provides Web Crypto.
export function sourceChecksum(source) {
  const bytes = source.data;
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export async function sourceSha256(source) {
  if (!globalThis.crypto?.subtle) return null;
  const bytes = source.data instanceof Uint8Array
    ? new Uint8Array(source.data.buffer, source.data.byteOffset, source.data.byteLength)
    : Uint8Array.from(source.data);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function sourceIdentity(source) {
  return {width: source.width, height: source.height, checksum: sourceChecksum(source)};
}

export async function createPublicRecord(plan, source, maskInput) {
  const mask = normalizeMask(maskInput);
  const identity = sourceIdentity(source);
  const sha256 = await sourceSha256(source);
  const record = {
    format: PUBLIC_RECORD_FORMAT,
    version: PUBLIC_RECORD_VERSION,
    projection: 'rectilinear',
    source: {...identity, ...(sha256 ? {sha256} : {})},
    view: plan.cam.settings,
    anchors: plan.points,
    sourceUp: plan.frame.up,
    sampling: plan.sampling,
    mask
  };
  return JSON.stringify(record, null, 2) + '\n';
}

export function parsePublicRecord(text) {
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    throw Error('公开记录不是有效的 JSON。');
  }
  if (!record || record.format !== PUBLIC_RECORD_FORMAT) {
    throw Error('不是本展台签出的公开取景记录。');
  }
  if (record.version !== PUBLIC_RECORD_VERSION) {
    throw Error('公开记录版本不受支持。');
  }
  if (!record.source || !Number.isInteger(record.source.width) ||
      !Number.isInteger(record.source.height)) {
    throw Error('公开记录缺少源图尺寸。');
  }
  record.mask = normalizeMask(record.mask);
  if (record.view) {
    // Validate the frozen framing shape without building a plan; createPlan
    // will perform the full range check when the librarian re-cuts.
    const v = record.view;
    if (![v.yaw, v.pitch, v.fov, v.width, v.height].every(Number.isFinite)) {
      throw Error('公开记录中的画幅条件无效。');
    }
  }
  return record;
}

export function sourceMatchesRecord(record, source) {
  if (!record?.source || !source) return false;
  if (record.source.width !== source.width || record.source.height !== source.height) {
    return false;
  }
  if (record.source.checksum && record.source.checksum !== sourceChecksum(source)) {
    return false;
  }
  return true;
}

export async function verifyRecordSource(record, source) {
  if (!sourceMatchesRecord(record, source)) return false;
  if (record.source.sha256) {
    const actual = await sourceSha256(source);
    if (actual && actual !== record.source.sha256) return false;
  }
  return true;
}

export function compileRecordMask(record) {
  return compileMask(record.mask);
}
