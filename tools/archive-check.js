// 档案解释子系统的流程检查：
//   node tools/archive-check.js
// 覆盖：相容解释求解、四个跨接缝/分类样本、临时排除记录、试新增确认、
//       矛盾证据回退与全幅旧图环绕取样、批准台账冻结、成片分类渲染。
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {bilinear} from '../projection/bilinear.js';
import {createPlan} from '../projection/plan.js';
import {
  createDemoScenario, DEMO_PROBES, trialSeamConfirmation,
} from '../projection/archive/demo-archive.js';
import {evaluatePoint, STATUS, auditSummary} from '../projection/archive/decision.js';
import {renderGatedPlate, resolutionSummary, CLASS_CODE} from '../projection/archive/plate.js';
import {createApprovalLedger, resolutionFingerprint} from '../projection/archive/approval.js';
import {contradictionReport, resolveInterpretations} from '../projection/archive/model.js';

function probe(scenario, spec, overrides = {}) {
  return evaluatePoint({
    archive: scenario.archive, source: scenario.source,
    confirmations: scenario.evidence, u: spec.u, v: spec.v,
    ...overrides,
  });
}

const checks = [];
function check(name, fn) { checks.push([name, fn]); }

check('档案结构与相容解释集合', () => {
  const s = createDemoScenario();
  const res = resolveInterpretations(s.archive, s.evidence);
  assert.equal(res.allCount, 8, '两个版本共 8 个整轮解释（甲 3×2，乙 2×1）');
  assert.equal(res.compatible.length, 6, 'R-02 缺拍区排除乙版本后，甲版本 3×2=6 个相容解释');
  const summary = resolutionSummary(res);
  const vB = summary.rejectedVersions.find(v => v.versionId === 'V-B');
  assert.ok(vB, '乙版本应被证据拒绝');
  assert.equal(vB.count, 2);
  assert.ok(vB.reasons.includes('missing-region-violated'));
  // R-01 曝光区与全部甲记录相容
  assert.ok(res.compatible.every(I => I.exposed.has('150,110')));
});

check('核对点 A：中心全记录实拍，相邻贡献仅一份曝光 -> 解释分歧且存在可取色解释', () => {
  const s = createDemoScenario();
  const a = DEMO_PROBES.find(p => p.id === 'A');
  const r = probe(s, a);
  assert.equal(r.status, STATUS.DISAGREEMENT, auditSummary(r));
  const adjacent = r.cornerAudits.find(c => c.key === a.expectCornerTexel);
  const center = r.cornerAudits.find(c => c.key === '0,90');
  assert.ok(adjacent && center);
  assert.equal(center.consensus.exposedCount, 6, '中心纹素 (0,90) 在 6 个相容解释中全部曝光');
  assert.equal(adjacent.consensus.exposedCount, 2, '相邻 (719,90) 仅 ba-full × 2 个 BB 选择曝光');
  assert.equal(adjacent.consensus.total, 6);
  const exposingRecords = [...new Set(adjacent.consensus.exposingRecords.map(x => x.recordId))];
  assert.deepEqual(exposingRecords, ['ba-full']);
  assert.ok(r.colorableCount >= 1, '必须能找到一个照常取色的整轮解释');
  assert.ok(r.colorable.some(c => c.picks.BA === 'ba-full'));
  // 造成阻挡的相容记录被标出
  const blocker = r.blockers.find(b => b.code === STATUS.DISAGREEMENT);
  assert.ok(blocker.blockingRecords.some(x => x.recordId === 'ba-seam-stop'));
  assert.ok(blocker.blockingRecords.some(x => x.recordId === 'ba-mid-gap'));
  assert.match(auditSummary(r), /解释分歧/);
});

check('核对点 B：两侧实拍但一份记录禁止跨停扫边 -> 已曝光但不能借色', () => {
  const s = createDemoScenario();
  const b = DEMO_PROBES.find(p => p.id === 'B');
  const r = probe(s, b);
  assert.equal(r.status, STATUS.EDGE_BLOCKED, auditSummary(r));
  for (const key of ['719,130', '0,130']) {
    const c = r.cornerAudits.find(x => x.key === key);
    assert.equal(c.consensus.allExposed, true, `${key} 两侧都实拍且共同确认`);
  }
  assert.equal(r.cornerAudits.length, 2);
  const edge = r.edgeAudits.find(e => e.edge.key === 'v:719.5');
  assert.ok(edge, '应标出实际越过的接缝边 v:719.5');
  const records = edge.hits.map(h => h.recordId);
  assert.deepEqual([...new Set(records)], ['ba-seam-stop'], '只有 ba-seam-stop 声明该停扫边');
  const blocker = r.blockers.find(x => x.code === STATUS.EDGE_BLOCKED);
  assert.ok(blocker.records.some(x => x.recordId === 'ba-seam-stop'));
  // 仍存在不越该边的相容解释，可照常取色
  assert.ok(r.colorableCount >= 1);
  assert.ok(r.colorable.every(c => c.picks.BA !== 'ba-seam-stop'));
});

check('核对点 C：源文件纹素自身 alpha=0 -> 实拍透明', () => {
  const s = createDemoScenario();
  const c = DEMO_PROBES.find(p => p.id === 'C');
  const r = probe(s, c);
  assert.equal(r.status, STATUS.SHOT_TRANSPARENT, auditSummary(r));
  const corner = r.cornerAudits[0];
  assert.equal(corner.key, '200,200');
  assert.equal(corner.alpha, 0);
  assert.equal(corner.consensus.allExposed, true, '档案解释都认为曝光，透明来自实拍数据本身');
});

check('核对点 D：落在编号缺拍区 -> 确认缺拍', () => {
  const s = createDemoScenario();
  const d = DEMO_PROBES.find(p => p.id === 'D');
  const r = probe(s, d);
  assert.equal(r.status, STATUS.CONFIRMED_MISSING, auditSummary(r));
  assert.equal(r.cornerAudits[0].missingRegionId, 'R-02');
  assert.ok(r.blockers.some(b => b.regionId === 'R-02'));
});

check('临时排除 ba-full 后核对点 A 变为一致缺拍且无可取色解释', () => {
  const s = createDemoScenario();
  const a = DEMO_PROBES.find(p => p.id === 'A');
  const trial = probe(s, a, {excludeRecordId: 'ba-full'});
  assert.equal(trial.compatibleCount, 4, '排除一份 BA 记录后剩 2×2=4 个解释');
  assert.equal(trial.status, STATUS.UNEXPOSED, auditSummary(trial));
  assert.equal(trial.colorableCount, 0, '唯一曝光相邻纹素的记录被排除后，没有能照常取色的解释');
  assert.ok(a.trialExcludeExpectStatus === STATUS.UNEXPOSED);
});

check('临时排除 ba-seam-stop 后核对点 B 恢复可取色（与 A 结果不同）', () => {
  const s = createDemoScenario();
  const b = DEMO_PROBES.find(p => p.id === 'B');
  const trial = probe(s, b, {excludeRecordId: 'ba-seam-stop'});
  assert.equal(trial.status, STATUS.OK, auditSummary(trial));
  assert.ok(trial.color && trial.color[3] === 255, '可取色时输出不透明颜色');
  assert.equal(trial.colorableCount, 4);
});

check('试新增跨接缝曝光确认后 A 可取色', () => {
  const s = createDemoScenario();
  const a = DEMO_PROBES.find(p => p.id === 'A');
  const extra = [trialSeamConfirmation('R-TRIAL-A', 90)];
  const trial = probe(s, a, {extraConfirmations: extra});
  assert.equal(trial.status, STATUS.OK, auditSummary(trial));
  assert.equal(trial.compatibleCount, 2, '新增确认把相容解释收敛到 ba-full × BB 两记录');
  assert.deepEqual(trial.trialConfirmationIds, ['R-TRIAL-A']);
});

check('同样试新增接缝确认后 B 仍被停扫边阻挡（两处结果不同）', () => {
  const s = createDemoScenario();
  const b = DEMO_PROBES.find(p => p.id === 'B');
  const extra = [trialSeamConfirmation('R-TRIAL-B', 130)];
  const trial = probe(s, b, {extraConfirmations: extra});
  assert.equal(trial.status, STATUS.EDGE_BLOCKED, auditSummary(trial));
  assert.equal(trial.compatibleCount, 6, 'B 两侧本就全部曝光，确认不过滤任何记录');
  assert.ok(trial.blockers.some(x => x.records?.some(r => r.recordId === 'ba-seam-stop')));
});

check('无相容记录：指出矛盾证据', () => {
  const s = createDemoScenario();
  const evidence = [...s.evidence, s.contradiction];
  const res = resolveInterpretations(s.archive, evidence);
  assert.equal(res.compatible.length, 0);
  const report = contradictionReport(res);
  assert.ok(report.directClashes.some(c => c.regionA === 'R-01' && c.regionB === 'R-99'));
  const r = evaluatePoint({archive: s.archive, source: s.source, confirmations: evidence, u: 0.1, v: 0.5});
  assert.equal(r.status, STATUS.CONTRADICTION);
  assert.ok(r.contradiction.regions.some(x => x.regionId === 'R-99'));
});

check('矛盾时继续用上次批准快照，全幅旧图仍可环绕取样', () => {
  const s = createDemoScenario();
  const plan = createPlan({yaw: 180, pitch: 18, fov: 84, width: 64, height: 36}, null, 'bilinear');
  const approved = renderGatedPlate({plan, source: s.source, archive: s.archive, confirmations: s.evidence});
  const ledger = createApprovalLedger();
  const fpBefore = resolutionFingerprint({archiveId: s.archive.id, grid: s.archive, confirmations: s.evidence, plan, mode: 'gated'});
  ledger.approve({plate: approved, plan, fingerprint: fpBefore, evidence: s.evidence});
  const frozenPixels = ledger.approved.plate.pixels;
  // 加入矛盾正式证据并尝试重算
  const conflicting = [...s.evidence, s.contradiction];
  const bad = renderGatedPlate({plan, source: s.source, archive: s.archive, confirmations: conflicting});
  assert.equal(bad.contradiction, true);
  assert.equal(bad.counts[STATUS.CONTRADICTION], 64 * 36);
  // 上次批准的局部成片像素引用与内容保持不变
  assert.equal(ledger.approved.plate.pixels, frozenPixels);
  assert.equal(ledger.approved.plate.pixels.length, 64 * 36 * 4);
  // 全幅旧图在接缝 u=0 处仍按经度循环取样，同时拿到列 719 与列 0 的标记色
  const out = new Uint8ClampedArray(4);
  bilinear(s.source, 0, 90.5 / 360, out, 0); // 与 A 同行 v，gx=-0.5 处的接缝混合
  // u=0 => x=-0.5，行 v=90.5/360 => y=90，dy=0；列权重各半
  // 青 (0,240,255) 与品红 (255,0,240) 按 alpha 加权后经 Uint8Clamped 舍入
  assert.deepEqual([...out], [128, 120, 248, 255], '环绕取样必须同时取得接缝两侧标记纹素');
});

check('批准指纹随正式证据变化，点查试验不改指纹', () => {
  const s = createDemoScenario();
  const plan = createPlan({yaw: 0, pitch: 0, fov: 84, width: 32, height: 32}, null, 'nearest');
  const f1 = resolutionFingerprint({archiveId: s.archive.id, grid: s.archive, confirmations: s.evidence, plan, mode: 'gated'});
  const f2 = resolutionFingerprint({archiveId: s.archive.id, grid: s.archive, confirmations: [...s.evidence, s.contradiction], plan, mode: 'gated'});
  assert.notEqual(f1, f2);
  const ledger = createApprovalLedger();
  ledger.approve({fingerprint: f1});
  assert.equal(ledger.approved.fingerprint, f1);
  // 临时排除只发生在 evaluatePoint 的 options 里，不接触台账
  probe(s, DEMO_PROBES[0], {excludeRecordId: 'ba-full'});
  assert.equal(ledger.approved.fingerprint, f1);
});

check('成片渲染：透明像素 alpha=0，分类计数与类图一致，中心像素正对核对点 B', () => {
  const s = createDemoScenario();
  // 奇数尺寸使中心像素 (32,16) 的射线恰好是 yaw=180/pitch=24.75 的中心射线，
  // 与核对点 B 的 UV (u=0, v=130.5/360) 重合。
  const plan = createPlan({yaw: 180, pitch: 24.75, fov: 84, width: 65, height: 33}, null, 'bilinear');
  const plate = renderGatedPlate({plan, source: s.source, archive: s.archive, confirmations: s.evidence});
  assert.equal(plate.pixels.length, 65 * 33 * 4);
  assert.equal(plate.classes.length, 65 * 33);
  const centerIdx = 16 * 65 + 32;
  assert.equal(plate.classes[centerIdx], CLASS_CODE[STATUS.EDGE_BLOCKED], '中心像素应判定为已曝光但不能借色');
  assert.equal(plate.pixels[centerIdx * 4 + 3], 0);
  const blockedByClass = {};
  for (let i = 0; i < plate.classes.length; i++) {
    const cls = plate.classes[i];
    const off = i * 4;
    if (cls !== 0) {
      assert.equal(plate.pixels[off + 3], 0, '被分类为阻挡的像素必须全透明');
      blockedByClass[cls] = (blockedByClass[cls] ?? 0) + 1;
    } else {
      assert.equal(plate.pixels[off + 3], 255, '可取色像素不透明');
    }
  }
  assert.ok(plate.counts[STATUS.EDGE_BLOCKED] > 0, `应有不能借色像素，实际 ${JSON.stringify(plate.counts)}`);
  assert.ok(plate.counts[STATUS.DISAGREEMENT] > 0, `跨接缝上部应出现解释分歧像素，实际 ${JSON.stringify(plate.counts)}`);
});

export async function runArchiveChecks() {
  for (const [name, fn] of checks) {
    await fn();
    console.log(`archive:${name} 通过`);
  }
  console.log(`archive 全部 ${checks.length} 项检查通过`);
}

const invoked = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invoked) runArchiveChecks().catch(error => { console.error(error); process.exit(1); });
