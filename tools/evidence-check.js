// 多证据校平（地平点 + 竖直参照）流程检查。
// 运行：node tools/evidence-check.js [场景名]；不带参数执行全部场景。
//
// 对应需求：容差内支持（边界也算）、竖直三条件、重合/相反无效、重复与接缝去重、
// 最多舍弃上限、最大支持集合、唯一集合 + 可靠角差门控、并列/退化/方向歧义保留旧姿态、
// 乱序与删误标同判定、中心保持与超范围提示、记录往返一致。

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';

import {solveConsensus, DEFAULT_POLICY, normalizePolicy} from '../projection/consensus.js';
import {
  prepareEvidence, evaluateHorizon, evaluateVertical, makeVertical, angleBetweenRays,
} from '../projection/evidence.js';
import {horizonV} from '../projection/horizon-line.js';
import {toUV, toRay} from '../projection/sphere.js';
import {unit, dot} from '../projection/vector.js';
import {worldFrame} from '../projection/world-frame.js';
import {degrees, radians} from '../projection/angle.js';
import {levelUp} from '../projection/level.js';
import {createPlan, createPlanWithUp} from '../projection/plan.js';
import {planLevelingApply, planCenterUV, planCenterRay} from '../projection/center.js';
import {buildViewRecord, parseViewRecord, exportPlan} from '../projection/record.js';
import {demo, demoAnchors, demoUp} from '../projection/demo.js';
import {createEvidenceStore} from '../web/evidence-store.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const U0 = unit([0.15, 1, 0.2]); // 与内置示例同一已知朝上方向
const FRAME = worldFrame(U0);

const angleDeg = (a, b) => degrees(angleBetweenRays(a, b));
const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

function horizonAt(u, up = U0) {
  return [u, horizonV(up, u)];
}

// 由已知朝上方向构造一条几何合法的竖直参照（两端射线共面于 U 与水平方位 w）。
function verticalAt(phiDeg, topElevDeg, bottomElevDeg, up = U0, frame = FRAME) {
  const phi = radians(phiDeg);
  const w = [0, 1, 2].map(i => Math.sin(phi) * frame.east[i] + Math.cos(phi) * frame.forward[i]);
  const rayAt = eDeg => {
    const e = radians(eDeg);
    return [0, 1, 2].map(i => Math.cos(e) * w[i] + Math.sin(e) * up[i]);
  };
  return {top: toUV(rayAt(topElevDeg)), bottom: toUV(rayAt(bottomElevDeg))};
}

function mixedEvidence() {
  const horizons = [0.12, 0.33, 0.55, 0.78, 0.93].map((u, i) => {
    const [uu, vv] = horizonAt(u);
    return {id: `H${i + 1}`, u: uu, v: vv};
  });
  const verticals = [
    {id: 'V1', ...verticalAt(20, 25, 5)},
    {id: 'V2', ...verticalAt(140, 18, -2)},
  ];
  return {horizons, verticals};
}

const POL = {horizonTolDeg: 1, verticalTolDeg: 2, maxDiscard: 0, reliableAngleDeg: 5};

// 确定性洗牌（仅用于乱序等价检查）。
function shuffledRecords(evidence, seed = 7) {
  let s = seed >>> 0;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  const records = [
    ...evidence.horizons.map(h => ({kind: 'horizon', id: h.id, u: h.u, v: h.v})),
    ...evidence.verticals.map(v => ({kind: 'vertical', id: v.id, top: v.top, bottom: v.bottom})),
  ];
  for (let i = records.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [records[i], records[j]] = [records[j], records[i]];
  }
  return records;
}

function allSupportAt(evidence, up, policy) {
  const prepared = prepareEvidence(evidence, policy);
  return prepared.pool.every(e => {
    const r = e.kind === 'horizon'
      ? evaluateHorizon(e.obs.ray, up, policy.horizonTolDeg * Math.PI / 180)
      : evaluateVertical(e.obs, up, policy.verticalTolDeg * Math.PI / 180);
    return r.ok;
  });
}

const scenarios = {
  // 1. 原两点校平仍然可用；纯地平点共识按“上下方向未定”保留约定路径。
  legacyTwoPoint() {
    const up = levelUp(demoAnchors);
    assert.ok(angleDeg(up, demoUp) < 1e-9);
    const plan = createPlan({yaw: 0, pitch: 0, fov: 84, width: 65, height: 33}, demoAnchors);
    assert.ok(angleDeg(plan.frame.up, demoUp) < 1e-9);

    const ev = {horizons: demoAnchors.map(([u, v], i) => ({id: `H${i + 1}`, u, v}))};
    const verdict = solveConsensus(ev, POL);
    assert.equal(verdict.status, 'hold');
    assert.equal(verdict.reason, 'sign-ambiguous');
    assert.ok(verdict.legacyUp && angleDeg(verdict.legacyUp, demoUp) < 1e-9);
    // 两点近重合仍由原函数拒绝。
    assert.throws(() => levelUp([[0.5, 0.5], [0.5001, 0.5]]), /两点|过近|正对/);
  },

  // 2. 精确混合证据：唯一集合、全部采纳、输出方向贴近真值且满足容差。
  exactMixedApply() {
    const ev = mixedEvidence();
    const v = solveConsensus(ev, POL);
    assert.equal(v.status, 'apply', v.message);
    assert.equal(v.bestCount, 7);
    assert.equal(v.discardCount, 0);
    assert.deepEqual(v.adopted.map(a => a.id), ['H1', 'H2', 'H3', 'H4', 'H5', 'V1', 'V2']);
    assert.equal(v.rejected.length, 0);
    assert.ok(angleDeg(v.up, U0) < 1e-2, `up 偏差 ${angleDeg(v.up, U0)}°`);
    assert.ok(v.spreadDeg > 0 && v.spreadDeg <= POL.reliableAngleDeg + 1e-9);
    assert.ok(allSupportAt(ev, v.up, POL), '给出的 up 必须让集合内每条观察都在容差内');
    assert.ok(v.message.includes('H1') && v.message.includes('V1'));
    // 判定对象必须可直接 JSON 序列化进下载记录。
    assert.doesNotThrow(() => JSON.stringify(v));
  },

  // 3. 容差边界：恰在边界算支持；超出一点不算。竖直三条件逐项验证。
  toleranceBoundaryAndVerticalRules() {
    const U = [0, 1, 0];
    const tau = radians(2);
    const at = e => [0, Math.sin(radians(e)), Math.cos(radians(e))];
    const boundary = evaluateHorizon(at(2), U, tau);
    assert.ok(close(boundary.angleDeg, 2, 1e-9));
    assert.equal(boundary.ok, true, '角度恰在容差边界应算支持');
    const over = evaluateHorizon(at(2.5), U, tau);
    assert.equal(over.ok, false);

    // 竖直参照平面偏离恰为 2°（边界），其余条件良好。
    const n = [0, Math.sin(tau), Math.cos(tau)];
    const ea = [-1, 0, 0];
    const eb = [0, -Math.cos(tau), Math.sin(tau)];
    const onPlane = thetaDeg => {
      const t = radians(thetaDeg);
      return [0, 1, 2].map(i => Math.cos(t) * ea[i] + Math.sin(t) * eb[i]);
    };
    const ref = makeVertical({top: toUV(onPlane(-45)), bottom: toUV(onPlane(-20))}, 0);
    const rBoundary = evaluateVertical(ref, U, tau);
    assert.ok(close(rBoundary.planeAngleDeg, 2, 1e-7));
    assert.equal(rBoundary.planeOk, true);
    assert.equal(rBoundary.projOk, true);
    assert.equal(rBoundary.orderOk, true);
    assert.equal(rBoundary.ok, true);
    const rTight = evaluateVertical(ref, U, radians(1.9));
    assert.equal(rTight.planeOk, false);
    assert.equal(rTight.ok, false);

    // 两端地平面投影夹角恰为 90°：严格小于 90° 不成立。
    const perp = makeVertical({
      top: toUV(unit([1, 0.5, 0])),
      bottom: toUV(unit([0, 0.2, 1])),
    }, 1);
    const r90 = evaluateVertical(perp, U, radians(90));
    assert.ok(close(r90.projAngleDeg, 90, 1e-6), `proj=${r90.projAngleDeg}`);
    assert.equal(r90.projOk, false);
    assert.equal(r90.orderOk, true);
    assert.equal(r90.ok, false);

    // 上下标记颠倒：在反向候选 up 下顺序条件失败。
    const good = makeVertical(verticalAt(0, 25, 5, U, worldFrame(U)), 2);
    const flipped = evaluateVertical(good, [0, -1, 0], radians(5));
    assert.equal(flipped.orderOk, false);
    assert.equal(flipped.ok, false);
  },

  // 4. 重合/相反视线不构成有效竖直参照；无效条目不占支持、不进采纳。
  invalidEndpointReferences() {
    const coincident = prepareEvidence({verticals: [{id: 'Vx', top: [0.5, 0.4], bottom: [0.5, 0.4]}]}, POL);
    assert.equal(coincident.verticals.length, 0);
    assert.equal(coincident.invalidVerticals.length, 1);
    assert.equal(coincident.invalidVerticals[0].reason, 'coincident-or-opposite');

    const opposite = prepareEvidence({verticals: [{id: 'Vo', top: [0.5, 0], bottom: [0.5, 1]}]}, POL);
    assert.equal(opposite.invalidVerticals.length, 1);

    const onlyInvalid = solveConsensus({verticals: [{top: [0.5, 0.3], bottom: [0.5, 0.3]}]}, POL);
    assert.equal(onlyInvalid.status, 'hold');
    assert.equal(onlyInvalid.reason, 'no-evidence');

    const ev = mixedEvidence();
    ev.verticals.push({id: 'Vbad', top: [0.2, 0.5], bottom: [0.2, 0.5]});
    const v = solveConsensus(ev, POL);
    assert.equal(v.status, 'apply');
    assert.equal(v.invalidCount, 1);
    assert.ok(!v.adopted.some(a => a.id === 'Vbad'));
  },

  // 5. 重复录入只算一次；接缝两侧同一标记等效；乱序与重复不改变判定。
  dedupSeamAndOrder() {
    assert.equal(prepareEvidence({horizons: [[0.2, 0.4], [0.2, 0.4], [0.20000001, 0.4]]}, POL).horizons.length, 1);
    const seam = prepareEvidence({horizons: [[0, 0.5], [1, 0.5]]}, POL);
    assert.equal(seam.horizons.length, 1, 'u=0 与 u=1 是接缝两侧同一方向');

    const ev = mixedEvidence();
    const base = solveConsensus(ev, POL);
    assert.equal(base.status, 'apply');

    const duplicated = solveConsensus({
      horizons: [...ev.horizons, ...ev.horizons],
      verticals: [...ev.verticals, ...ev.verticals],
    }, POL);
    assert.equal(duplicated.status, 'apply');
    assert.equal(duplicated.bestCount, 7, '重复录入不得翻倍计票');
    assert.ok(angleDeg(duplicated.up, base.up) < 1e-9);

    const shuffled = solveConsensus(shuffledRecords(ev, 11), POL);
    assert.equal(shuffled.status, 'apply');
    assert.ok(angleDeg(shuffled.up, base.up) < 1e-8, '乱序录入应得到同一姿态');
    assert.deepEqual(
      shuffled.adopted.map(a => a.cid).sort(),
      base.adopted.map(a => a.cid).sort(),
    );

    // 同一批剩余证据（先求全量再删误标）应与直接求解干净批次同判定。
    const withOutlier = {
      horizons: [...ev.horizons, {id: 'OX', u: 0.02, v: 0.97}],
      verticals: ev.verticals,
    };
    const full = solveConsensus(withOutlier, {...POL, maxDiscard: 1});
    assert.equal(full.status, 'apply');
    assert.equal(full.rejected[0].id, 'OX');
    const cleaned = solveConsensus(ev, POL);
    assert.ok(angleDeg(full.up, cleaned.up) < 1e-7, '删掉误标后剩余证据应得到同一判定');
  },

  // 6. 最大支持条数 + 舍弃上限：K 不足时保留并指明，K 足够时采纳最大集合。
  discardCapAndMaxSupport() {
    const inliers = [0.1, 0.35, 0.62, 0.88].map((u, i) => {
      const [uu, vv] = horizonAt(u);
      return {id: `I${i + 1}`, u: uu, v: vv};
    });
    const v1 = {id: 'V1', ...verticalAt(30, 22, 4)};
    const o1 = toUV(unit([0.2, 0.9, -0.4]));
    const o2 = toUV(unit([-0.6, 0.7, 0.35]));
    const ev = {
      horizons: [...inliers, {id: 'O1', u: o1[0], v: o1[1]}, {id: 'O2', u: o2[0], v: o2[1]}],
      verticals: [v1],
    };
    const tight = {horizonTolDeg: 1, verticalTolDeg: 2, reliableAngleDeg: 5};

    for (const k of [0, 1]) {
      const r = solveConsensus(ev, {...tight, maxDiscard: k});
      assert.equal(r.status, 'hold');
      assert.ok(r.blockers.some(b => b.code === 'discard-cap'));
      assert.equal(r.discardCount, 2);
    }
    const accepted = solveConsensus(ev, {...tight, maxDiscard: 2});
    assert.equal(accepted.status, 'apply', accepted.message);
    assert.deepEqual(accepted.adopted.map(a => a.id), ['I1', 'I2', 'I3', 'I4', 'V1']);
    assert.deepEqual(accepted.rejected.map(r => r.id).sort(), ['O1', 'O2']);

    const reversed = solveConsensus([
      ...[...ev.horizons].reverse().map(h => ({kind: 'horizon', ...h})),
      ...[...ev.verticals].reverse().map(v => ({kind: 'vertical', ...v})),
    ], {...tight, maxDiscard: 2});
    assert.equal(reversed.status, 'apply');
    assert.ok(angleDeg(reversed.up, accepted.up) < 1e-9);

    assert.throws(() => normalizePolicy({maxDiscard: -1}), /舍弃/);
    assert.throws(() => normalizePolicy({horizonTolDeg: 0}), /horizonTolDeg/);
  },

  // 7. 同条数的不同集合 -> 并列歧义，保留旧姿态（调用方行为）并给出可区分建议。
  tieSetsAsksForMoreEvidence() {
    const UA = unit([0.1, 1, 0.05]);
    const UB = unit([-0.35, 0.92, 0.18]);
    const pair = (up, us, prefix) => us.map((u, i) => {
      const [uu, vv] = horizonAt(u, up);
      return {id: `${prefix}${i + 1}`, u: uu, v: vv};
    });
    const ev = {
      horizons: [...pair(UA, [0.12, 0.38], 'A'), ...pair(UB, [0.62, 0.88], 'B')],
      verticals: [],
    };
    const r = solveConsensus(ev, {horizonTolDeg: 0.8, verticalTolDeg: 2, maxDiscard: 2, reliableAngleDeg: 5});
    assert.equal(r.status, 'hold');
    assert.equal(r.reason, 'tie-sets');
    assert.ok(r.competingSets.length >= 2);
    const idSets = r.competingSets.map(s => [...s.ids].sort().join(','));
    assert.ok(idSets.some(s => s.includes('A1') && s.includes('A2')));
    assert.ok(idSets.some(s => s.includes('B1') && s.includes('B2')));
    assert.ok(r.needed.some(n => n.includes('增补') || n.includes('标记')));
  },

  // 8. 标记接近重合无法定倾斜 -> degenerate；加入独立竖直参照后可解。
  nearCoincidentDegeneracyRescuedByVertical() {
    const close = {
      horizons: [
        {id: 'C1', ...(() => { const [u, v] = horizonAt(0.5); return {u, v}; })()},
        {id: 'C2', ...(() => { const [u, v] = horizonAt(0.502); return {u, v}; })()},
      ],
      verticals: [],
    };
    const r = solveConsensus(close, {horizonTolDeg: 1, verticalTolDeg: 2, maxDiscard: 0, reliableAngleDeg: 5});
    assert.equal(r.status, 'hold');
    assert.equal(r.reason, 'degenerate');
    assert.match(r.message, /接近重合|重合/);

    const rescued = solveConsensus({...close, verticals: [{id: 'V1', ...verticalAt(30, 22, 4)}]},
      {horizonTolDeg: 1.5, verticalTolDeg: 3, maxDiscard: 0, reliableAngleDeg: 20});
    assert.equal(rescued.status, 'apply', rescued.message);
    assert.deepEqual(rescued.adopted.map(a => a.id).sort(), ['C1', 'C2', 'V1']);
    assert.ok(allSupportAt({...close, verticals: [{id: 'V1', ...verticalAt(30, 22, 4)}]}, rescued.up,
      {horizonTolDeg: 1.5, verticalTolDeg: 3}));
  },

  // 9. 可靠角差门控：散布超 R 保留，放宽 R 后应用。
  reliableAngleGate() {
    const ev = mixedEvidence();
    const tight = solveConsensus(ev, {...POL, reliableAngleDeg: 0.5});
    assert.equal(tight.status, 'hold');
    assert.equal(tight.reason, 'spread-too-large');
    assert.ok(tight.spreadDeg > 0.5);
    const loose = solveConsensus(ev, {...POL, reliableAngleDeg: 10});
    assert.equal(loose.status, 'apply');
    assert.ok(loose.spreadDeg <= 10 + 1e-9);
  },

  // 10. 中心保持：应用新姿态时只调水平朝向，原中心位置留在中心；超范围先提示。
  centerPreservationAndRangePrompt() {
    const settings = {yaw: 18, pitch: 0, fov: 84, width: 640, height: 360};
    const plan = createPlan(settings, demoAnchors, 'bilinear');
    const centerUV = planCenterUV(plan);

    const aimSame = planLevelingApply({oldPlan: plan, newUp: demoUp, settings});
    assert.equal(aimSame.ok, true);
    assert.equal(aimSame.manual, false);
    assert.ok(close(aimSame.yaw, 18, 1e-6), `yaw=${aimSame.yaw}`);
    assert.equal(aimSame.pitch, 0, '自动保持只调整水平朝向，pitch 不变');
    assert.ok(aimSame.residualDeg < 1e-6);
    assert.deepEqual(aimSame.centerUV.map(x => Number(x.toFixed(10))), centerUV.map(x => Number(x.toFixed(10))));

    const verdict = solveConsensus(mixedEvidence(), POL);
    const aimNew = planLevelingApply({oldPlan: plan, newUp: verdict.up, settings});
    assert.equal(aimNew.ok, true, aimNew.message);
    assert.equal(aimNew.pitch, 0);
    // 用规划出的 yaw 与新姿态重建计划：新计划的中心射线应指向原中心位置。
    const rePlan = createPlanWithUp({...settings, yaw: aimNew.yaw, pitch: aimNew.pitch}, verdict.up);
    assert.ok(angleDeg(planCenterRay(rePlan), planCenterRay(plan)) < 0.01);

    // 用户把中心选在天顶（v=0 对应 +y）：超出相机俯仰表达范围，要求先选中心。
    const polePlan = {frame: worldFrame([0, 1, 0]), cam: {forward: [0, 0, 1]}};
    const chosenPole = planLevelingApply({
      oldPlan: polePlan, newUp: [0, 1, 0], settings, chosenCenterUV: [0.5, 0],
    });
    assert.equal(chosenPole.ok, false);
    assert.equal(chosenPole.needsChoice, true);
    assert.equal(chosenPole.reason, 'center-angle-range');

    // 自动保持时原中心恰在新姿态极点方向（方位退化）。
    const poleCenterPlan = {frame: worldFrame([0, 1, 0]), cam: {forward: [0, 1, 0]}};
    const autoPole = planLevelingApply({oldPlan: poleCenterPlan, newUp: [0, 1, 0], settings});
    assert.equal(autoPole.ok, false);
    assert.equal(autoPole.needsChoice, true);
    assert.equal(autoPole.reason, 'center-out-of-range');

    // 水平调整后原中心落在当前取景纵向角域之外。
    const zCenterPlan = {frame: worldFrame([0, 1, 0]), cam: {forward: [0, 0, 1]}};
    const tiltedUp = unit([0, Math.cos(radians(40)), Math.sin(radians(40))]);
    const outFraming = planLevelingApply({oldPlan: zCenterPlan, newUp: tiltedUp, settings});
    assert.equal(outFraming.ok, false);
    assert.equal(outFraming.needsChoice, true);
    assert.equal(outFraming.reason, 'center-out-of-framing');

    // 用户手动选一个普通中心：yaw+pitch 精确居中且可应用。
    const manual = planLevelingApply({
      oldPlan: plan, newUp: demoUp, settings, chosenCenterUV: [0.3, 0.42],
    });
    assert.equal(manual.ok, true);
    assert.equal(manual.manual, true);
    const manualPlan = createPlanWithUp({...settings, yaw: manual.yaw, pitch: manual.pitch}, demoUp);
    assert.ok(angleDeg(planCenterRay(manualPlan), toRay(0.3, 0.42)) < 1e-6);
  },

  // 11. 记录往返：下载 JSON 携带证据/策略/判定，重开可恢复并复算同一判定。
  recordRoundTripAndStore() {
    const ev = mixedEvidence();
    const verdict = solveConsensus(ev, POL);
    const settings = {yaw: 18, pitch: 0, fov: 84, width: 640, height: 360};
    const plan = createPlan(settings, demoAnchors, 'bilinear');
    const state = {
      sourceName: '内置示例全景',
      horizons: ev.horizons,
      verticals: ev.verticals,
      policy: POL,
      trustedUp: plan.frame.up,
      trustedSource: 'demo-two-point',
      verdict,
      lastApply: {yaw: 18, pitch: 0},
    };
    const record = buildViewRecord({plan, source: demo(), evidenceState: state});
    assert.equal(record.version, 2);
    assert.equal(record.projection, 'rectilinear');
    assert.deepEqual(record.view, settings);
    assert.equal(record.calibration.horizons.length, 5);
    assert.equal(record.calibration.verticals.length, 2);
    assert.equal(record.calibration.verdict.status, 'apply');

    const text = JSON.stringify(record);
    const reopened = parseViewRecord(text);
    assert.equal(reopened.calibration.verdict.up.length, 3);

    // 经过浏览器 store 的 load 路径恢复，并用恢复的证据重新求解得到同一判定。
    const store = createEvidenceStore();
    store.load(reopened.calibration);
    assert.equal(store.state.horizons.length, 5);
    assert.equal(store.state.verticals.length, 2);
    assert.equal(store.state.policy.reliableAngleDeg, 5); // 与 POL 一致（POL R=5）
    const reVerdict = solveConsensus(store.evidenceInput(), store.state.policy);
    assert.equal(reVerdict.status, 'apply');
    assert.ok(angleDeg(reVerdict.up, verdict.up) < 1e-9);

    // exportPlan 在计划挂了 evidenceState 时写出同一批校准信息。
    plan.evidenceState = store.serialize();
    const exported = JSON.parse(exportPlan(plan, demo()));
    assert.ok(exported.calibration);
    assert.equal(exported.calibration.horizons.length, 5);
    assert.throws(() => parseViewRecord('{"hello":1}'), /记录/);
    assert.throws(() => parseViewRecord('not json'), /JSON/);
  },

  // 12. 界面接线：app.js 引用的每个 DOM id 都在 index.html 中存在。
  domWiring() {
    const html = readFileSync(join(HERE, '..', 'index.html'), 'utf8');
    const app = readFileSync(join(HERE, '..', 'web', 'app.js'), 'utf8');
    const ids = new Set([...app.matchAll(/\$\('([A-Za-z0-9_-]+)'\)/g)].map(m => m[1]));
    assert.ok(ids.size >= 12);
    for (const id of ids) {
      assert.ok(html.includes(`id="${id}"`), `app.js 引用的 #${id} 未在 index.html 中定义`);
    }
    for (const id of ['pol-discard', 'pol-htol', 'pol-vtol', 'pol-reliab', 'evidence-list', 'verdict', 'center-banner', 'record-file', 'open-record'])
      assert.ok(html.includes(`id="${id}"`), `缺少新控件 #${id}`);
  },
};

const keys = process.argv[2] ? [process.argv[2]] : Object.keys(scenarios);
for (const key of keys) {
  if (!Object.hasOwn(scenarios, key)) throw Error(`未知的证据检查场景：${key}`);
  scenarios[key]();
  console.log(`${key} 通过`);
}
