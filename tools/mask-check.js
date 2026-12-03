import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import zlib from 'node:zlib';
import {raster} from '../projection/raster.js';
import {createPlan} from '../projection/plan.js';
import {describe} from '../projection/describe.js';
import {compileMask} from '../projection/mask-geometry.js';
import {maskCoverage} from '../projection/mask-coverage.js';
import {classifyOutputPixel, projectPublic} from '../projection/public-render.js';
import {publicDescribe, formatPublicProbe} from '../projection/public-probe.js';
import {
  createPublicRecord,
  parsePublicRecord,
  verifyRecordSource
} from '../projection/mask-record.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(root, '.cache/mask-check');
const W = 64;
const H = 32;
const MASK_COLOR = [255, 0, 255];
const anchors = [[.2, .5], [.8, .5]];
const targetSettings = {yaw: 2.8125, pitch: 49.5, fov: 84, width: 65, height: 33};
const target = {x: 32, y: 16};
const targetOffset = (target.y * targetSettings.width + target.x) * 4;

function makeSource(change = false) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      data[i] = (x * 4 + y * 7) % 256;
      data[i + 1] = (x * 2 + y * 11) % 256;
      data[i + 2] = (x * 7 + y * 3) % 256;
      data[i + 3] = 255;
    }
  }
  if (change) {
    data[0] = (data[0] + 17) % 256;
    data[(6 * W + 32) * 4] = (data[(6 * W + 32) * 4] + 31) % 256;
  }
  return raster(W, H, data);
}

const mask = {
  color: MASK_COLOR,
  confirm: [.5, .16],
  // Full ring around the north pole; the closing edge crosses the u=0/1 seam.
  outer: [
    [.03, .24], [.15, .22], [.30, .21], [.45, .21],
    [.55, .21], [.70, .22], [.85, .24], [.97, .22]
  ],
  // A second wrapped loop: a hole crossing the same longitude seam.
  holes: [[
    [.94, .06], [.99, .06], [.01, .06], [.06, .06],
    [.06, .12], [.01, .12], [.99, .12], [.94, .12]
  ]]
};

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(image) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(image.width, 0);
  ihdr.writeUInt32BE(image.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = image.width * 4;
  const rgba = Buffer.from(image.pixels.buffer, image.pixels.byteOffset, image.pixels.byteLength);
  const raw = Buffer.alloc((stride + 1) * image.height);
  for (let y = 0; y < image.height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, {level: 9})),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

async function cutRecordText(text, sourceImage, plan) {
  const record = parsePublicRecord(text);
  if (!(await verifyRecordSource(record, sourceImage))) {
    throw new Error('源图校验不一致');
  }
  return projectPublic(sourceImage, plan, record.mask);
}

export async function runMaskCheck() {
  await mkdir(outDir, {recursive: true});
  const source = makeSource();
  const compiled = compileMask(mask);
  const coverage = maskCoverage(source, compiled);
  assert.ok(coverage.covered[(6 * W + 32)] === 1, '平滑足迹中的第 6 行目标纹素应为遮盖纹素');
  assert.equal(coverage.covered[(7 * W + 32)], 0, '最近点中心所在第 7 行纹素应合规');
  assert.equal(coverage.covered[(2 * W + 1)], 0, '跨缝孔内部的安全纹素不应被遮盖');
  assert.ok(coverage.count > 100, '球面外圈和跨缝孔应栅格出遮盖纹素集合');

  const bilinearPlan = createPlan(targetSettings, anchors, 'bilinear');
  const internalReading = describe(bilinearPlan, source, target.x, target.y);
  assert.equal(internalReading.column, 32);
  assert.equal(internalReading.row, 7);
  assert.ok(Math.abs(internalReading.longitude - 2.8125) < 1e-8);
  assert.ok(Math.abs(internalReading.latitude - 49.5) < 1e-8);

  const footprint = classifyOutputPixel(source, bilinearPlan, coverage, target.x, target.y);
  assert.equal(footprint.covered, true);
  assert.ok(footprint.taps.some(tap => tap.id === 6 * W + 32 && tap.weight > .25));
  assert.ok(footprint.taps.some(tap => tap.id === 7 * W + 32 && tap.weight > .65));

  const publicBilinear = projectPublic(source, bilinearPlan, compiled, coverage);
  assert.deepEqual([...publicBilinear.pixels.slice(targetOffset, targetOffset + 4)], [...MASK_COLOR, 255]);
  await writeFile(resolve(outDir, 'public-bilinear.png'), encodePng(publicBilinear));

  const coveredProbe = publicDescribe(bilinearPlan, source, coverage, target.x, target.y);
  assert.deepEqual(coveredProbe, {
    kind: 'covered', covered: true, x: 32, y: 16, width: 65, height: 33
  });
  const safeText = JSON.stringify(coveredProbe);
  for (const leaked of ['longitude', 'latitude', 'column', 'row', 'u"', 'v"', 'color', 'ray', 'source']) {
    assert.ok(!safeText.includes(leaked), `公开遮盖点查询泄露 ${leaked}`);
  }
  assert.equal(formatPublicProbe(coveredProbe), '遮盖点 · 成片位置 (32, 16)');

  // A genuinely clear point inside the cross-seam hole still traces to source.
  const holeSettings = {yaw: -171.5625, pitch: 75.9375, fov: 84, width: 65, height: 33};
  const holePlan = createPlan(holeSettings, anchors, 'bilinear');
  const holeDecision = classifyOutputPixel(source, holePlan, coverage, 32, 16);
  assert.equal(holeDecision.covered, false);
  const holeImage = projectPublic(source, holePlan, compiled, coverage);
  const holeOffset = (16 * 65 + 32) * 4;
  const holeTexel = (2 * W + 1) * 4;
  assert.deepEqual(
    [...holeImage.pixels.slice(holeOffset, holeOffset + 4)],
    [...source.data.slice(holeTexel, holeTexel + 4)]
  );
  const holeProbe = publicDescribe(holePlan, source, coverage, 32, 16);
  assert.equal(holeProbe.kind, 'clear');
  assert.equal(holeProbe.column, 1);
  assert.equal(holeProbe.row, 2);

  // Export the signed-out record, reload it as a librarian would, and switch
  // the same framing to nearest-neighbor public point query/re-cut.
  const recordText = await createPublicRecord(bilinearPlan, source, mask);
  await writeFile(resolve(outDir, 'horizon-public-record.json'), recordText);
  const reloadedRecord = parsePublicRecord(recordText);
  assert.equal(reloadedRecord.format, 'horizon-plate-public-record');
  assert.equal(reloadedRecord.version, 2);
  assert.deepEqual(reloadedRecord.mask.color, MASK_COLOR);
  assert.equal(await verifyRecordSource(reloadedRecord, source), true);

  const nearestPlan = createPlan(targetSettings, reloadedRecord.anchors, 'nearest');
  const reloadedCompiled = compileMask(reloadedRecord.mask);
  const nearestCoverage = maskCoverage(source, reloadedCompiled);
  const nearestImage = projectPublic(source, nearestPlan, reloadedCompiled, nearestCoverage);
  assert.deepEqual(
    [...nearestImage.pixels.slice(targetOffset, targetOffset + 4)],
    [...source.data.slice((7 * W + 32) * 4, (7 * W + 32) * 4 + 4)]
  );
  await writeFile(resolve(outDir, 'public-nearest-reopened.png'), encodePng(nearestImage));
  const nearestProbe = publicDescribe(nearestPlan, source, nearestCoverage, target.x, target.y);
  assert.equal(nearestProbe.kind, 'clear');
  assert.equal(nearestProbe.covered, false);
  assert.equal(nearestProbe.column, 32);
  assert.equal(nearestProbe.row, 7);
  assert.ok(Math.abs(nearestProbe.longitude - 2.8125) < 1e-8);
  assert.ok(Math.abs(nearestProbe.latitude - 49.5) < 1e-8);

  // The frozen record mask wins even if an unrelated editor draft is present.
  const unrelatedDraftMask = {
    color: [0, 0, 0], confirm: [.5, .5],
    outer: [[.1, .1], [.2, .1], [.1, .2]], holes: []
  };
  const draftImage = projectPublic(source, nearestPlan, unrelatedDraftMask);
  assert.notDeepEqual([...draftImage.pixels.slice(targetOffset, targetOffset + 4)], [...nearestImage.pixels.slice(targetOffset, targetOffset + 4)]);
  const recordAgain = projectPublic(source, nearestPlan, reloadedRecord.mask);
  assert.deepEqual([...recordAgain.pixels], [...nearestImage.pixels]);

  // Invalid handoff records and source mismatch must not replace the last good
  // publishable image reference.
  let lastPublishable = publicBilinear;
  const wrongSource = makeSource(true);
  assert.equal(wrongSource.width, source.width);
  assert.equal(wrongSource.height, source.height);
  await assert.rejects(() => cutRecordText(recordText, wrongSource, bilinearPlan), /源图校验不一致/);
  assert.equal(lastPublishable, publicBilinear);

  const baseRecord = JSON.parse(recordText);
  const invalidSelf = {
    ...baseRecord,
    mask: {...baseRecord.mask, outer: [[.2, .2], [.8, .2], [.2, .8], [.8, .8]]}
  };
  await assert.rejects(
    () => cutRecordText(JSON.stringify(invalidSelf), source, bilinearPlan),
    /轮廓自交/
  );
  assert.equal(lastPublishable, publicBilinear);

  const invalidArc = {
    ...baseRecord,
    mask: {...baseRecord.mask, outer: [[.25, .5], [.75, .5], [.5, .2]]}
  };
  await assert.rejects(
    () => cutRecordText(JSON.stringify(invalidArc), source, bilinearPlan),
    /球面短弧不唯一/
  );
  assert.equal(lastPublishable, publicBilinear);

  const invalidTouch = {
    ...baseRecord,
    mask: {...baseRecord.mask, holes: [[[.5, .1], [.03, .24], [.2, .15]]]}
  };
  await assert.rejects(
    () => cutRecordText(JSON.stringify(invalidTouch), source, bilinearPlan),
    /孔的边擦到外圈/
  );
  assert.equal(lastPublishable, publicBilinear);

  console.log('mask 核验通过：跨缝围极外圈、跨缝孔、平滑足迹遮盖、安全点回查、记录重开 nearest、四类拒绝条件');
  console.log(`PNG 核验产物：${resolve(outDir, 'public-bilinear.png')}`);
  console.log(`PNG 核验产物：${resolve(outDir, 'public-nearest-reopened.png')}`);
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  runMaskCheck().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
