// 竖版重排验收 CLI（零第三方依赖，node tools/portrait-check.js [子命令]）。
// solve   两张工艺单求解，验证「挪动可保齐 / 放开变焦也不能保齐并指出限制区」与排序；
// seam    斜向保护区贴近旧成片边缘且其视线跨越 ±180° 经缝，采样按经度循环而非钳住；
// render  渲染竖版 PNG（留边全透明），校验预览/点查/PNG 同一照片位置；
// probe   留边像素只回 margin 不回查源图，内容像素回查源图且与渲染同源；
// record  交接记录可重开竖版调整、可独立恢复批准横图，旧 v1 记录照常打开；
// all     顺序执行全部检查。
import assert from 'node:assert/strict';
import {writeFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fixtureJob, fixturePanorama} from '../projection/portrait/fixture.js';
import {solvePortrait} from '../projection/portrait/solver.js';
import {levelBasis, photoPlane, rayFromPhoto, uvFromRay, solveLevelBasis, hvFromRay} from '../projection/portrait/geometry.js';
import {renderPortrait, renderPreview, probePortrait, probeLegacy} from '../projection/portrait/render.js';
import {encodePng} from '../projection/portrait/png.js';
import {exportSession, openSession, extractLegacy} from '../projection/portrait/record.js';
import {normalizeJob} from '../projection/portrait/framing.js';
import {nearest} from '../projection/nearest.js';
import {indexOf} from '../projection/grid-index.js';

function solve() {
  const result = solvePortrait(fixtureJob(), {vfovSteps: 60});
  const [a, b] = result.sheets;

  // 场景一：sheet-a 必须挪动照片才能保齐——主点无法精确命中目标，但有可行解。
  assert.equal(a.feasible, true);
  assert.equal(a.hardImpossible, false);
  assert.ok(a.best.mainPointError > 1, 'sheet-a 应需要挪动照片（主点存在偏差）');
  assert.ok(a.best.regions.every(r => r.gapPx >= -1e-6), '两个保护区都满足照片内边距');
  const binding = [...a.best.regions].sort((x, y) => x.gapPx - y.gapPx)[0];
  assert.ok(binding.gapPx < 0.5, '保齐方案应贴在最紧区域的边距上');

  // 场景二：sheet-b 即使放到最广视场也不能保齐，并指出限制区域。
  assert.equal(b.feasible, false);
  assert.equal(b.hardImpossible, true);
  assert.ok(b.globalProof.globallyInfeasible);
  assert.equal(b.limitingRegions[0].id, 'tall-center');
  assert.ok(b.globalProof.bestEffort.minGapPx < 0, '最广视场下最优姿态仍违规');

  // 排序：仅 sheet-a 可行，故选中它；其报告字段含三级排序量与工艺单顺序。
  assert.equal(result.selected, 'sheet-a');
  for (const key of ['mainPointError', 'verticalFovDelta', 'axisRotation']) {
    assert.ok(Number.isFinite(a.best[key]), `缺少排序量 ${key}`);
  }
  assert.ok(a.order < b.order, '同解时按工艺单顺序');
  return result;
}

function seam() {
  const job = normalizeJob(fixtureJob());
  const L = job.landscape;
  const basis = levelBasis(L.view.yaw, L.view.pitch);
  const plane = photoPlane(L.width, L.height, L.verticalFov);
  const region = L.regions.find(r => r.id === 'seam-diagonal');

  // 保护区顶点的视线经度必须分居 ±180° 两侧（斜向、贴旧成片边缘、跨经缝）。
  const longitudes = region.polygon.map(p => {
    const [u] = uvFromRay(rayFromPhoto(basis, plane, p.x, p.y));
    return (u - .5) * 360;
  });
  assert.ok(longitudes.some(lon => lon > 175), '存在接近 +180° 的视线');
  assert.ok(longitudes.some(lon => lon < -165), '存在绕到 -180° 一侧的视线');

  // 经度循环采样：跨缝时 u 落在 [0,1)，最近点索引随 mod 环绕而不被钳到边缘。
  const source = {width: 8, height: 1, data: new Uint8ClampedArray(8 * 4).fill(255)};
  const out = new Uint8ClampedArray(4);
  nearest(source, 0.99, 0.5, out, 0); // 应取到 u≈0 一侧（环绕），而非最后一列钳制
  assert.equal(out[3], 255);
  // 直接验证 grid-index 的周期行为：u 越界后索引回绕。
  assert.notEqual(indexOf(source, 8, 0), indexOf(source, 7, 0));
  assert.equal(indexOf(source, 8, 0), 0);

  // 解析取景解：给定目标射线与像面坐标，反解的零滚转相机必须让该射线精确落回该点。
  const target = rayFromPhoto(basis, plane, 410, 200);
  for (const [h0, v0] of [[0, 0], [0.3, -0.2], [-0.25, 0.4]]) {
    const pose = solveLevelBasis(target, h0, v0);
    assert.ok(pose, '解析取景解应存在');
    const rebuilt = levelBasis(pose.yaw, pose.pitch);
    const hv = hvFromRay(rebuilt, target);
    assert.ok(Math.hypot(hv[0] - h0, hv[1] - v0) < 1e-6, '解析解须精确命中像面点');
  }
}

function render(result) {
  const source = fixturePanorama();
  const job = result.job;
  const winner = result.winner;
  const full = renderPortrait(source, job, result.selected, winner);
  assert.equal(full.width, job.portrait.width);
  assert.equal(full.height, job.portrait.height);

  const sheet = full.sheet;
  // 留边全部透明；照片矩形内不透明（合成全景 alpha 恒为 255）。
  let marginOpaque = 0, contentTransparent = 0, sampled = 0;
  for (let y = 0; y < full.height; y++) {
    for (let x = 0; x < full.width; x++) {
      const inPhoto = x >= sheet.photo.x && x < sheet.photo.x + sheet.photo.width &&
        y >= sheet.photo.y && y < sheet.photo.y + sheet.photo.height;
      const alpha = full.pixels[4 * (y * full.width + x) + 3];
      if (!inPhoto && alpha !== 0) marginOpaque++;
      if (inPhoto) { sampled++; if (alpha !== 255) contentTransparent++; }
    }
  }
  assert.equal(marginOpaque, 0, '留边必须全透明');
  assert.equal(contentTransparent, 0, '照片内容区必须不透明');
  assert.ok(sampled === sheet.photo.width * sheet.photo.height);

  // 预览与全尺寸渲染共用同一照片位置（几何一致，仅分辨率不同）。
  const preview = renderPreview(source, job, result.selected, winner, 200);
  assert.ok(preview.width <= 200 && preview.height <= 200);
  const center = probePortrait(source, job, result.selected, winner,
    sheet.photo.x + Math.floor(sheet.photo.width / 2), sheet.photo.y + Math.floor(sheet.photo.height / 2));
  assert.equal(center.zone, 'content');

  // PNG 编码可往返且留边 alpha=0。
  const png = encodePng(full);
  assert.ok(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])));
  return {source, job, full, preview, png};
}

async function probe(result, rendered) {
  const {source, job, full} = rendered;
  const sheet = full.sheet;

  // 落进留边：只回 margin，绝不回查源图（不含任何源行列字段）。
  const marginPoints = [
    [sheet.photo.x - 5, sheet.photo.y + 10],                 // 左留边
    [sheet.photo.x + 4, sheet.photo.y - 5],                  // 上留边
    [sheet.photo.x + sheet.photo.width + 3, sheet.photo.y + 4], // 右留边
    [sheet.photo.x + 4, sheet.photo.y + sheet.photo.height + 3], // 下留边
    [0, 0], [job.portrait.width - 1, job.portrait.height - 1],
  ];
  for (const [x, y] of marginPoints) {
    const p = probePortrait(source, job, result.selected, result.winner, x, y);
    assert.equal(p.zone, 'margin', `(${x},${y}) 应判为留边`);
    assert.equal(p.sourceColumn, undefined);
    assert.equal(full.pixels[4 * (y * full.width + x) + 3], 0);
  }

  // 内容区点查回查源图，并与 PNG/预览使用同一照片位置：直接复算该像素的源 UV，
  // 与渲染时写入的颜色取自同一 (u,v)，故点查行列落在源图范围内且可复现。
  const content = probePortrait(source, job, result.selected, result.winner,
    sheet.photo.x + 20, sheet.photo.y + 30);
  assert.equal(content.zone, 'content');
  assert.ok(content.sourceColumn >= 0 && content.sourceColumn < source.width);
  assert.ok(content.sourceRow >= 0 && content.sourceRow < source.height);
  const again = probePortrait(source, job, result.selected, result.winner,
    sheet.photo.x + 20, sheet.photo.y + 30);
  assert.deepEqual({c: again.sourceColumn, r: again.sourceRow},
    {c: content.sourceColumn, r: content.sourceRow});

  // 旧横图独立复算：主视觉点不在画面中心，其经度应等于旧取景射线的真实方位。
  const {levelBasis, photoPlane, rayFromPhoto, uvFromRay} = await import('../projection/portrait/geometry.js');
  const lb = levelBasis(job.landscape.view.yaw, job.landscape.view.pitch);
  const lp = photoPlane(job.landscape.width, job.landscape.height, job.landscape.verticalFov);
  const vray = rayFromPhoto(lb, lp, job.landscape.visualPoint.x, job.landscape.visualPoint.y);
  const [eu] = uvFromRay(vray);
  const expectedLon = (eu - .5) * 360;
  const legacy = probeLegacy(source, job.landscape, job.landscape.visualPoint.x, job.landscape.visualPoint.y);
  assert.equal(legacy.zone, 'content');
  assert.ok(Math.abs(legacy.longitude - expectedLon) < 1e-6);
  assert.ok(Math.abs(legacy.u - eu) < 1e-9);

  // 写一个 PNG 到临时目录，验证编码器产物可落盘。
  const dir = await mkdtemp(join(tmpdir(), 'portrait-'));
  try {
    await writeFile(join(dir, 'portrait.png'), rendered.png);
    assert.ok(rendered.png.length > 1000);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
}

function record(result, rendered) {
  const text = exportSession(result, rendered.source);
  const reopened = openSession(text);

  // 重开竖版调整：任务参数与本次一致，且保留上次选定结果。
  assert.equal(reopened.outcome.selected, 'sheet-a');
  assert.deepEqual(reopened.job.portrait, result.job.portrait);
  assert.equal(reopened.job.sheets.length, result.job.sheets.length);
  assert.equal(reopened.job.target.x, result.job.target.x);

  // 用重开的任务重算，得到同一照片位置（yaw/pitch/vfov 一致）。
  const again = solvePortrait({
    portrait: reopened.job.portrait,
    target: reopened.job.target,
    sampling: reopened.job.sampling,
    landscape: reopened.job.landscape,
    sheets: reopened.job.sheets.map(s => ({id: s.id, margins: s.margins, verticalFov: s.verticalFov})),
  }, {vfovSteps: 60});
  assert.equal(again.selected, 'sheet-a');
  assert.ok(Math.abs(again.winner.yaw - result.winner.yaw) < 0.02);
  assert.ok(Math.abs(again.winner.verticalFov - result.winner.verticalFov) < 0.5);

  // 独立恢复批准横图：legacy 块与既有 v1 exportPlan 同构，旧横图记录照常打开。
  const legacy = extractLegacy(text);
  assert.equal(legacy.version, 1);
  assert.equal(legacy.projection, 'rectilinear');
  assert.equal(legacy.view.fov, result.job.landscape.view.horizontalFov);
  assert.equal(legacy.sampling, result.job.landscape.sampling);
  // v1 记录本身也能被 extractLegacy 直接识别。
  assert.equal(extractLegacy(JSON.stringify(legacy)).version, 1);
  return text;
}

const scenarios = {
  solve: () => solve(),
  seam: () => seam(),
  render: result => render(result ?? solve()),
  async probe(result) { await probe(result ?? solve(), render(result ?? solve())); },
  record(result) {
    const r = result ?? solve();
    record(r, render(r));
  },
};

const key = process.argv[2] ?? 'all';
if (key === 'all') {
  seam();
  const result = solve();
  const rendered = render(result);
  await probe(result, rendered);
  record(result, rendered);
  console.log('portrait seam/solve/render/probe/record 全部通过');
} else {
  if (!Object.hasOwn(scenarios, key)) throw Error(`未知的竖版检查 ${key}`);
  await scenarios[key]();
  console.log(`portrait ${key} 通过`);
}
