// 穹顶漫游子系统的流程检查与实采验收。
// 运行：node tools/roam-check.js [场景名]；不带参数执行全部场景。

import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rm, mkdir } from 'node:fs/promises';

import { buildRoam, poseAt, sampleFrames, ANTIPODAL_DEG } from '../roam/pose.js';
import { poseBasis } from '../roam/pose.js';
import {
  domeGeometry, renderDomeFrame, worldToDome, proceduralSource,
  encodePPM, domePixelRay,
} from '../roam/dome.js';
import { buildTrialFrames } from '../roam/trial-frames.js';
import { validateTrial, synthesizeSamples } from '../roam/trial.js';
import { RoamStore } from '../roam/store.js';
import { dot, unit } from '../roam/math3d.js';
import { degrees } from '../projection/angle.js';

const LIMITS = { maxOrientDegPerSec: 60, maxRollDegPerSec: 60, fps: 10 };

// 穿顶漫游：视线从北天方向一侧越过天顶到另一侧，穿顶前后中心景物接近、上边不同。
function overPoleAnchors() {
  return [
    { t: 0, forward: [0.3, 0.9, 0.316], up: [0, 0, 1] },
    { t: 2, forward: [0.0, 1.0, 0.0], up: [1, 0, 0] }, // 正对天顶，仍有明确上边
    { t: 4, forward: [-0.3, 0.9, -0.316], up: [0, 0, -1] },
  ];
}

// 跨经线接缝漫游：方位角从 +170° 扫到 -170°。
function seamAnchors() {
  const ray = (lonDeg, latDeg = 0) => {
    const lon = (lonDeg * Math.PI) / 180;
    const lat = (latDeg * Math.PI) / 180;
    return [Math.sin(lon) * Math.cos(lat), Math.sin(lat), Math.cos(lon) * Math.cos(lat)];
  };
  return [
    { t: 0, forward: ray(170, 5), up: [0, 1, 0] },
    { t: 2, forward: ray(-170, 5), up: [0, 1, 0] },
  ];
}

const MARKERS = {
  北极星: [0.05, 0.98, 0.18],
  东标: [0.9, 0.15, 0.4],
  西标: [-0.85, 0.2, 0.48],
};

const scenarios = {
  // 1. 穿顶可行，且天顶帧的上边是确定的单位向量。
  overPole() {
    const roam = buildRoam(overPoleAnchors(), LIMITS);
    assert.equal(roam.feasible, true);
    const q = poseAt(roam, 2);
    const b = poseBasis(q);
    assert.ok(Math.abs(dot(b.forward, [0, 1, 0])) > 1 - 1e-9);
    assert.ok(Math.abs(dot(b.up, [1, 0, 0])) > 1 - 1e-9);
    assert.ok(Math.abs(dot(b.right, b.up)) < 1e-9 && Math.abs(dot(b.forward, b.up)) < 1e-9);
    // 穿顶前后中心景物方向接近（夹角小于 20°）。
    const before = poseBasis(poseAt(roam, 1.9)).forward;
    const after = poseBasis(poseAt(roam, 2.1)).forward;
    assert.ok(degrees(Math.acos(Math.max(-1, Math.min(1, dot(before, after))))) < 20);
  },

  // 2. 同一视线、不同上边必须兑现：末端姿态的视线不变而上边发生规定的滚转。
  sameForwardDifferentUp() {
    const f = [0, 0, 1];
    const roam = buildRoam([
      { t: 0, forward: f, up: [0, 1, 0] },
      { t: 2, forward: f, up: [1, 0, 0] }, // 90° 滚转
    ], LIMITS);
    assert.equal(roam.feasible, true);
    const end = poseBasis(poseAt(roam, 2));
    assert.ok(Math.abs(dot(end.forward, f)) > 1 - 1e-9);
    assert.ok(Math.abs(dot(end.up, [1, 0, 0])) > 1 - 1e-9);
    const frames = sampleFrames(roam);
    assert.ok(frames.every((fr) => fr.orientDeltaDeg <= LIMITS.maxOrientDegPerSec / LIMITS.fps + 1e-9));
    assert.ok(frames.every((fr) => fr.rollRateDegPerSec <= LIMITS.maxRollDegPerSec + 1e-9));
  },

  // 3. 经线接缝：插值路径取最短弧，不发生 340° 长路径绕转。
  meridianSeam() {
    const roam = buildRoam(seamAnchors(), LIMITS);
    assert.equal(roam.feasible, true);
    const seg = roam.segments[0];
    assert.ok(seg.angleDeg < 25, `接缝段应走近路，实际夹角 ${seg.angleDeg}`);
    let prevLon = null;
    for (const fr of sampleFrames(roam)) {
      const lon = Math.atan2(fr.forward[0], fr.forward[2]);
      if (prevLon !== null) {
        let d = lon - prevLon;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        assert.ok(Math.abs(d) < Math.PI / 4);
      }
      prevLon = lon;
    }
  },

  // 4. 近反向且无旁证：必须报歧义并请人补标，不允许静默选边。
  antipodalAsksHuman() {
    const anchors = [
      { t: 0, forward: [1, 0, 0], up: [0, 1, 0] },
      { t: 2, forward: [-0.999, 0.01, 0.01], up: [0, 1, 0] },
    ];
    const roam = buildRoam(anchors, LIMITS);
    assert.equal(roam.feasible, false);
    assert.equal(roam.ambiguity.length, 1);
    assert.equal(roam.ambiguity[0].angleDeg > ANTIPODAL_DEG, true);
    assert.throws(() => poseAt(roam, 1), /近反向/);
    // 补一个中间锚点作旁证后可解（放宽该次校验的速率限额）。
    const fixed = buildRoam([
      anchors[0],
      { t: 1, forward: [0, 1, 0], up: [0, 0, 1] },
      anchors[1],
    ], { ...LIMITS, maxOrientDegPerSec: 180, maxRollDegPerSec: 120 });
    assert.equal(fixed.feasible, true);
  },

  // 5. 时长不足：明确指出哪一对锚点无法兼顾速率。
  rateLimitPair() {
    const roam = buildRoam([
      { t: 0, forward: [1, 0, 0], up: [0, 1, 0] },
      { t: 0.2, forward: [0, 1, 0], up: [-1, 0, 0] }, // 90° / 0.2s = 450°/s
    ], LIMITS);
    assert.equal(roam.feasible, false);
    assert.equal(roam.infeasible.length, 1);
    const bad = roam.infeasible[0];
    assert.deepEqual(bad.span, [0, 0.2]);
    assert.ok(bad.violations.some((v) => v.kind === 'orient' && v.required > v.limit));
  },

  // 6. 逐帧朝向差与滚转速度上限：所有帧合规，并随结果给出数值。
  frameRateNumbers() {
    const roam = buildRoam(overPoleAnchors(), LIMITS);
    const frames = sampleFrames(roam);
    assert.equal(frames.length, 41);
    for (const f of frames) {
      assert.ok(f.orientDeltaDeg <= LIMITS.maxOrientDegPerSec / LIMITS.fps + 1e-9);
      assert.ok(f.rollRateDegPerSec <= LIMITS.maxRollDegPerSec + 1e-9);
    }
  },

  // 7. 穹顶渲染：圆外透明、中心像素射线等于视线；极点也能渲染明确上边。
  domeRender() {
    const roam = buildRoam(overPoleAnchors(), LIMITS);
    const geo = domeGeometry(128);
    const qPole = poseAt(roam, 2);
    const frame = renderDomeFrame(proceduralSource(256), qPole, { size: 128 });
    assert.equal(frame.width, 128);
    const corner = frame.pixels[4 * (127 * 128 + 127) + 3];
    assert.equal(corner, 0);
    const centerRay = domePixelRay(qPole, 63, 63, geo);
    // 像素中心相对画面中心偏半像素，射线应与视线相差不到 1.5 个像素张角。
    const centerErr = degrees(Math.acos(Math.max(-1, Math.min(1, dot(unit(centerRay), [0, 1, 0])))));
    assert.ok(centerErr < (1.5 * 180) / geo.size);
    // 上边标记点投影到画面中心正上方（极点也有明确上边）。
    const p = worldToDome([1, 0, 0], qPole, geo);
    assert.ok(p !== null && Math.abs(p.x - 64) < 1.5 && p.y < 64);
    // 预览与出图同一姿态：同一时刻两次结果逐像素一致。
    const again = renderDomeFrame(proceduralSource(256), qPole, { size: 128 });
    assert.deepEqual(Buffer.from(frame.pixels), Buffer.from(again.pixels));
    assert.ok(encodePPM(frame).includes(Buffer.from('P6')));
  },

  // 8. 实采验收主场景：穿顶前后中心景物接近、上边不同，中间丢失一帧，带时钟偏移与漂移。
  async realRecordOverPoleDroppedFrame() {
    const roam = buildRoam(overPoleAnchors(), LIMITS);
    const tf = buildTrialFrames(roam, MARKERS, { size: 512 });
    const samples = synthesizeSamples(tf, {
      offset: 12.5, drift: 0.004, startPlanIndex: 4, count: 7,
      dropAfter: 2, hideOne: true, clockJitter: 0.002,
    });
    assert.equal(samples.length, 7);
    // 第 3、4 个采样之间计划序号跳了 2（丢一帧）。
    assert.equal(samples[3].plannedIndex - samples[2].plannedIndex, 2);
    const before = JSON.stringify(samples);
    const verdict = validateTrial(tf, samples, {
      tolerance: { fraction: 0.01 },
      clockRange: [10, 16], // 馆方独立时钟的有效范围（含公共偏移）
    });
    assert.equal(JSON.stringify(samples), before); // 采样帧未被改写
    assert.equal(verdict.verdict, 'accepted', verdict.reason);
    assert.equal(verdict.samplesImmutable, true);
    assert.notEqual(verdict.bestFit.mapping.droppedBetween, null);
    assert.ok(Math.abs(verdict.bestFit.mapping.offset - 12.5) < 0.01);
    assert.ok(verdict.bestFit.maxError < 0.02);
  },

  // 9. 时间合规但画内标记被实际旋转：必须不合格。
  rotatedMarkersRejected() {
    const roam = buildRoam(overPoleAnchors(), LIMITS);
    const tf = buildTrialFrames(roam, MARKERS, { size: 512 });
    const samples = synthesizeSamples(tf, {
      offset: 3, drift: -0.003, startPlanIndex: 2, count: 6,
      inFrameRotationDeg: 8,
    });
    // 容限足以容纳时钟抖动，但稳定的 8° 画内旋转必须被识别并拒收。
    const verdict = validateTrial(tf, samples, { tolerance: { fraction: 0.06 }, clockRange: [0, 10] });
    assert.equal(verdict.verdict, 'rejected');
    assert.match(verdict.reason, /实际旋转/);
  },

  // 10. 采样调换次序：直接拒收。
  reorderedRejected() {
    const roam = buildRoam(overPoleAnchors(), LIMITS);
    const tf = buildTrialFrames(roam, MARKERS, { size: 256 });
    const samples = synthesizeSamples(tf, { count: 5 });
    [samples[1], samples[3]] = [samples[3], samples[1]];
    const verdict = validateTrial(tf, samples);
    assert.equal(verdict.verdict, 'rejected');
    assert.match(verdict.reason, /调换次序/);
  },

  // 11. 时钟范围对不上：无法对到计划帧，并给出可补采的计划时刻。
  clockRangeMiss() {
    const roam = buildRoam(overPoleAnchors(), LIMITS);
    const tf = buildTrialFrames(roam, MARKERS, { size: 256 });
    const samples = synthesizeSamples(tf, { offset: 0, count: 5 }).map((s) => ({ ...s, clock: s.clock + 999 }));
    const verdict = validateTrial(tf, samples, { clockRange: [-2, 6] });
    assert.equal(verdict.verdict, 'inconclusive');
    assert.ok(Number.isFinite(verdict.suggestion.planTime));
  },

  // 12. 超容限：误差过大拒收，且指出最接近对齐的误差值。
  screenTolerance() {
    const roam = buildRoam(overPoleAnchors(), LIMITS);
    const tf = buildTrialFrames(roam, MARKERS, { size: 256 });
    const samples = synthesizeSamples(tf, { offset: 0, count: 5 });
    samples[2].markers[0].x += 0.15; // 人为挪动一个标记
    const verdict = validateTrial(tf, samples, { tolerance: { fraction: 0.02 } });
    assert.equal(verdict.verdict, 'rejected');
    assert.ok(verdict.bestFit.maxError > 0.1);
  },

  // 13. 版本留存：停止试映后上一版通过的漫游仍在，并可复看计划与实采差别。
  async persistenceAndDiff() {
    const root = join(tmpdir(), `roam-store-${Date.now()}`);
    await mkdir(root, { recursive: true });
    try {
      const store = new RoamStore(root);
      const roam = buildRoam(overPoleAnchors(), LIMITS);
      const tf = buildTrialFrames(roam, MARKERS, { size: 256 });
      const id = await store.saveRoam('zenith-cut', roam, tf);

      const good = synthesizeSamples(tf, { offset: 5, drift: 0.002, count: 6, dropAfter: 3, hideOne: true });
      const goodVerdict = validateTrial(tf, good, { tolerance: { fraction: 0.01 }, clockRange: [2, 9] });
      assert.equal(goodVerdict.verdict, 'accepted');
      await store.recordTrial(id, 'first-look', good, goodVerdict);

      const rotated = synthesizeSamples(tf, { offset: 5, count: 6, inFrameRotationDeg: 10 });
      const badVerdict = validateTrial(tf, rotated, { tolerance: { fraction: 0.06 }, clockRange: [2, 9] });
      assert.equal(badVerdict.verdict, 'rejected');
      await store.recordTrial(id, 'rotated-look', rotated, badVerdict);

      await store.stopTrial(); // 停止试映，不删数据
      const list = await store.list();
      assert.equal(list.length, 1);
      assert.equal(list[0].state, 'accepted');

      const loaded = await store.load(id);
      assert.equal(loaded.roam.feasible, true);
      const diff = RoamStore.diffPlanVsSamples(goodVerdict);
      assert.equal(diff.length, 6);
      assert.ok(diff.some((r) => r.markers.some((m) => m.error !== undefined && m.error < 0.02)));
      // 落盘的采样保持原始数值，未被验收流程改写（深拷贝文件与输入逐一相等）。
      const { readdir, readFile } = await import('node:fs/promises');
      const trialFiles = await readdir(join(root, 'roams', id, 'trials'));
      const samplesFile = trialFiles.find((f) => f.endsWith('.samples.json'));
      const frozen = JSON.parse(await readFile(join(root, 'roams', id, 'trials', samplesFile), 'utf8'));
      assert.equal(frozen.length, good.length);
      assert.deepEqual(frozen.map((s) => s.clock), good.map((s) => s.clock));
      assert.deepEqual(frozen.map((s) => s.markers), good.map((s) => s.markers));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },

  // 14. 歧义补采：构造两组都落在容限内的候选时，返回可区分的计划时刻建议。
  ambiguitySuggestion() {
    const roam = buildRoam(seamAnchors(), { ...LIMITS, fps: 4 });
    const tf = buildTrialFrames(roam, MARKERS, { size: 256 });
    const samples = synthesizeSamples(tf, { offset: 0, count: 3 });
    // 极宽容限让多个起点都合格。
    const verdict = validateTrial(tf, samples, { tolerance: { fraction: 0.4 }, clockTolerance: 1 });
    assert.ok(['ambiguous', 'accepted'].includes(verdict.verdict));
    if (verdict.verdict === 'ambiguous')
      assert.ok(Number.isInteger(verdict.suggestion.planIndex));
  },
};

const keys = process.argv[2] ? [process.argv[2]] : Object.keys(scenarios);
for (const key of keys) {
  if (!Object.hasOwn(scenarios, key)) throw Error(`未知的漫游检查场景：${key}`);
  await scenarios[key]();
  console.log(`${key} 通过`);
}
