// 视角记录的数据合同：下载的 JSON 同时携带画幅、采样、地平标记、
// 多证据批次、策略、最近一次可信校平与判定结果，使“重开记录”可以
// 继续核查原来的证据和判定，并让现有取景、源图反查与下载记录共用同一姿态。

export const RECORD_VERSION = 2;

export function buildViewRecord({plan, source, evidenceState = null} = {}) {
  if (!plan || !plan.cam) throw new Error('缺少取景计划，无法写出记录。');
  const record = {
    version: RECORD_VERSION,
    projection: 'rectilinear',
    source: {
      width: source?.width ?? null,
      height: source?.height ?? null,
      name: evidenceState?.sourceName ?? source?.name ?? null,
    },
    view: plan.cam.settings,
    anchors: plan.points ?? null,
    sourceUp: plan.frame.up,
    sampling: plan.sampling,
    calibration: null,
  };
  const state = evidenceState ?? plan.evidenceState ?? null;
  if (state) {
    record.calibration = {
      kind: 'evidence-consensus',
      horizons: Array.isArray(state.horizons) ? state.horizons : [],
      verticals: Array.isArray(state.verticals) ? state.verticals : [],
      policy: state.policy ?? null,
      trustedUp: Array.isArray(state.trustedUp) ? state.trustedUp : plan.frame.up,
      trustedSource: state.trustedSource ?? null,
      verdict: state.verdict ?? null,
      lastApply: state.lastApply ?? null,
      sourceName: state.sourceName ?? null,
    };
  }
  return record;
}

export function exportPlan(plan, source, evidenceState) {
  return JSON.stringify(buildViewRecord({plan, source, evidenceState}), null, 2) + '\n';
}

// 读取并基本校验视角记录；不做任何“修正”，原样返回数据供 UI 恢复。
export function parseViewRecord(text) {
  let rec;
  try {
    rec = typeof text === 'string' ? JSON.parse(text) : text;
  } catch {
    throw new Error('记录不是合法的 JSON 文件。');
  }
  if (!rec || typeof rec !== 'object' || rec.projection !== 'rectilinear')
    throw new Error('不是穹顶取景台的视角记录（缺少 rectilinear 合同）。');
  if (!rec.view || !['yaw', 'pitch', 'fov', 'width', 'height'].every(k => Number.isFinite(rec.view[k])))
    throw new Error('记录缺少完整的取景角度与画幅参数。');
  if (!Array.isArray(rec.sourceUp) || rec.sourceUp.length !== 3)
    throw new Error('记录缺少校平朝上方向。');
  if (rec.calibration && typeof rec.calibration !== 'object')
    throw new Error('记录中的证据批次格式无效。');
  return rec;
}
