// 成片渲染：对每个目标像素用与实际成像一致的射线求 UV，再走档案共同确认判定。
// 整轮解释只求解一次；只有 status==='ok' 的像素写入采样颜色，其余像素 alpha=0（透明），
// classes 记录四类（及矛盾/一致缺拍）分类，供分类着色与统计。
import {lookup} from '../lookup.js';
import {evaluateWithResolution, STATUS} from './decision.js';
import {resolveInterpretations} from './model.js';

export const CLASS_CODE = {
  [STATUS.OK]: 0,
  [STATUS.SHOT_TRANSPARENT]: 1,
  [STATUS.CONFIRMED_MISSING]: 2,
  [STATUS.DISAGREEMENT]: 3,
  [STATUS.EDGE_BLOCKED]: 4,
  [STATUS.UNEXPOSED]: 5,
  [STATUS.CONTRADICTION]: 6,
};

export function renderGatedPlate(options) {
  const {
    plan, source, archive, confirmations,
    excludeRecordId = null, extraConfirmations = [],
  } = options;
  const {width, height} = plan.cam.settings;
  const sampling = plan.sampling === 'nearest' ? 'nearest' : 'bilinear';
  const pixels = new Uint8ClampedArray(width * height * 4);
  const classes = new Uint8Array(width * height);
  const counts = {};

  const resolution = resolveInterpretations(archive, confirmations, {excludeRecordId, extraConfirmations});

  // 没有相容解释：整幅工作稿都无法按档案判定，调用方应回退到上次批准快照。
  if (resolution.compatible.length === 0) {
    for (let i = 0; i < width * height; i++) {
      classes[i] = CLASS_CODE[STATUS.CONTRADICTION];
      pixels[i * 4 + 3] = 0;
    }
    counts[STATUS.CONTRADICTION] = width * height;
    return {width, height, pixels, classes, counts, contradiction: true, resolution};
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [u, v] = lookup(plan, x, y);
      const audit = evaluateWithResolution({
        archive, source, confirmations, u, v, sampling,
        excludeRecordId, extraConfirmations, resolution,
      });
      const idx = y * width + x;
      const off = idx * 4;
      classes[idx] = CLASS_CODE[audit.status] ?? 0;
      counts[audit.status] = (counts[audit.status] ?? 0) + 1;
      if (audit.status === STATUS.OK && audit.color) {
        pixels[off] = audit.color[0];
        pixels[off + 1] = audit.color[1];
        pixels[off + 2] = audit.color[2];
        pixels[off + 3] = audit.color[3];
      } else {
        pixels[off + 3] = 0;
      }
    }
  }
  return {width, height, pixels, classes, counts, contradiction: false, resolution};
}

// 仅做整轮求解的轻量摘要（供面板/记录使用）
export function resolutionSummary(resolution) {
  const rejectedByCode = {};
  const rejectedVersions = new Map();
  for (const entry of resolution.rejected) {
    const vid = entry.interpretation.versionId;
    if (!rejectedVersions.has(vid)) rejectedVersions.set(vid, {versionId: vid, count: 0, reasons: new Set()});
    const bucket = rejectedVersions.get(vid);
    bucket.count++;
    for (const reason of entry.reasons) {
      rejectedByCode[reason.code] = (rejectedByCode[reason.code] ?? 0) + 1;
      bucket.reasons.add(reason.code);
    }
  }
  return {
    allInterpretations: resolution.allCount,
    compatible: resolution.compatible.length,
    rejected: resolution.rejected.length,
    rejectedByCode,
    rejectedVersions: [...rejectedVersions.values()].map(v => ({...v, reasons: [...v.reasons]})),
  };
}
