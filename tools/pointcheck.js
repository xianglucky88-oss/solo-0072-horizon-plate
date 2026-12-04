// 点查命令行：对内置跨接缝核对点输出实际参与纹素、越过边、阻挡记录、
// 可照常取色的整轮解释，以及临时排除/试新增后的结论变化。
//   node tools/pointcheck.js [A|B|C|D]
import {createDemoScenario, DEMO_PROBES, trialSeamConfirmation} from '../projection/archive/demo-archive.js';
import {evaluatePoint, auditSummary, STATUS_META} from '../projection/archive/decision.js';

const scenario = createDemoScenario();
const which = process.argv[2]?.toUpperCase();
const specs = which ? DEMO_PROBES.filter(p => p.id === which) : DEMO_PROBES;

function show(title, audit) {
  console.log('\n==================================================');
  console.log(title);
  console.log(auditSummary(audit));
  for (const c of audit.cornerAudits) {
    console.log(`  参与纹素 (${c.col},${c.row}) 权重=${c.weight.toFixed(3)} alpha=${c.alpha} 共同曝光=${c.consensus.exposedCount}/${c.consensus.total}`);
  }
  for (const e of audit.edgeAudits) {
    console.log(`  越过边 ${e.edge.key}；阻挡记录：${e.hits.map(h => `${h.versionId}/${h.bandId}/${h.recordId}`).join(', ')}`);
  }
  if (audit.status !== 'ok' && audit.colorableCount)
    console.log(`  可取色解释示例：${audit.colorable[0].interpretationId}（${Object.entries(audit.colorable[0].picks).map(([b, r]) => `${b}=${r}`).join('，')}）`);
}

for (const spec of specs) {
  const baseline = evaluatePoint({
    archive: scenario.archive, source: scenario.source, confirmations: scenario.evidence,
    u: spec.u, v: spec.v,
  });
  show(`核对点 ${spec.id} · ${spec.title} —— 正式判定【${STATUS_META[baseline.status].label}】`, baseline);

  if (spec.trialExclude) {
    const trial = evaluatePoint({
      archive: scenario.archive, source: scenario.source, confirmations: scenario.evidence,
      u: spec.u, v: spec.v, excludeRecordId: spec.trialExclude,
    });
    show(`  试验：临时排除记录 ${spec.trialExclude} —— 【${STATUS_META[trial.status].label}】`, trial);
  }
  if (spec.trialConfirmRow != null) {
    const extra = [trialSeamConfirmation(`R-TRIAL-${spec.id}`, spec.trialConfirmRow)];
    const trial = evaluatePoint({
      archive: scenario.archive, source: scenario.source, confirmations: scenario.evidence,
      u: spec.u, v: spec.v, extraConfirmations: extra,
    });
    show(`  试验：试新增跨零经线曝光确认（行 ${spec.trialConfirmRow}）—— 【${STATUS_META[trial.status].label}】`, trial);
  }
}
console.log('\n点查完成。');
