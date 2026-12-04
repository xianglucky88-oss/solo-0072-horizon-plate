// 点查判定：对一个落点 (u,v) 复算平滑取色的实际纹素与越过的边，
// 在全部相容整轮解释上做共同确认与借色边检查，给出四类透明原因与可照常取色的解释。
import {bilinear, } from '../bilinear.js';
import {nearest} from '../nearest.js';
import {
  footprintFor, weightedCorners, regionContains, texelKey,
} from './geometry.js';
import {
  resolveInterpretations, contradictionReport, bandAtRow,
} from './model.js';

export const STATUS = {
  OK: 'ok',
  SHOT_TRANSPARENT: 'shot-transparent',          // 实拍透明：原图像素自身 alpha=0
  CONFIRMED_MISSING: 'confirmed-missing',        // 确认缺拍：馆方编号缺拍区覆盖
  DISAGREEMENT: 'disagreement',                  // 解释分歧：相容解释对曝光不一致
  EDGE_BLOCKED: 'exposed-no-borrow',             // 已曝光但不能借色：有相容记录禁止越边
  UNEXPOSED: 'unexposed',                        // 所有相容解释一致未曝光（无编号确认）
  CONTRADICTION: 'contradiction',                // 没有任何相容解释
};

export const STATUS_META = {
  [STATUS.OK]: {label: '可取色', short: 'OK', color: '#7fd1a6'},
  [STATUS.SHOT_TRANSPARENT]: {label: '实拍透明', short: '实拍透明', color: '#d9d9d9'},
  [STATUS.CONFIRMED_MISSING]: {label: '确认缺拍', short: '确认缺拍', color: '#e06c5a'},
  [STATUS.DISAGREEMENT]: {label: '解释分歧', short: '解释分歧', color: '#f2b544'},
  [STATUS.EDGE_BLOCKED]: {label: '已曝光但不能借色', short: '不能借色', color: '#c084fc'},
  [STATUS.UNEXPOSED]: {label: '一致缺拍·待核证', short: '一致缺拍', color: '#8a4b3f'},
  [STATUS.CONTRADICTION]: {label: '证据矛盾·无相容解释', short: '矛盾', color: '#ff3b30'},
};

const CLASS_PRIORITY = {
  [STATUS.CONFIRMED_MISSING]: 1,
  [STATUS.SHOT_TRANSPARENT]: 2,
  [STATUS.DISAGREEMENT]: 3,
  [STATUS.UNEXPOSED]: 4,
};

function sourceAlpha(source, corner) {
  return source.data[corner.index + 3];
}

// 单个纹素在相容解释集合上的共同曝光状态
function texelConsensus(archive, compatible, col, row) {
  const key = texelKey(col, row);
  const states = compatible.map(I => {
    const owner = bandAtRow(archive, row);
    const bandId = owner?.band.id ?? null;
    return {
      interpretationId: I.id,
      versionId: I.versionId,
      versionLabel: I.versionLabel,
      bandId,
      recordId: bandId ? I.picks[bandId] : null,
      exposed: I.exposed.has(key),
    };
  });
  const exposedCount = states.filter(s => s.exposed).length;
  return {
    key, col, row, total: compatible.length, exposedCount,
    allExposed: compatible.length > 0 && exposedCount === compatible.length,
    noneExposed: exposedCount === 0, states,
    blockingRecords: states.filter(s => !s.exposed).map(s => ({
      versionId: s.versionId, bandId: s.bandId, recordId: s.recordId,
      interpretationId: s.interpretationId,
    })),
    exposingRecords: states.filter(s => s.exposed).map(s => ({
      versionId: s.versionId, bandId: s.bandId, recordId: s.recordId,
      interpretationId: s.interpretationId,
    })),
  };
}

// 判断某个解释能否对该落点“照常取色”：参与纹素都曝光，且实际跨过的边都不被该记录禁止。
export function canColorNormally(interpretation, fp, source) {
  for (const corner of weightedCorners(fp)) {
    if (!interpretation.exposed.has(corner.key)) return {ok: false, reason: 'texel-not-exposed', texel: corner.key};
    if (sourceAlpha(source, corner) === 0) return {ok: false, reason: 'source-alpha-zero', texel: corner.key};
  }
  for (const edge of fp.edges) {
    if (!edge.active) continue;
    const barrier = interpretation.barrierByKey.get(edge.key);
    if (barrier) return {ok: false, reason: 'edge-barrier', edge: edge.key, recordId: barrier.recordId};
  }
  return {ok: true};
}

// 点查主入口：先求解相容解释，再做落点判定。
// args: {archive, source, confirmations, u, v, sampling?, excludeRecordId?, extraConfirmations?}
export function evaluatePoint(args) {
  const {
    archive, confirmations = [], excludeRecordId = null, extraConfirmations = [],
  } = args;
  const resolution = resolveInterpretations(archive, confirmations, {excludeRecordId, extraConfirmations});
  return evaluateWithResolution({...args, resolution});
}

// 复用同一次求解结果的落点判定核心（成片逐像素时整轮只求解一次）。
export function evaluateWithResolution(args) {
  const {
    archive, source, confirmations = [], u, v, sampling = 'bilinear',
    excludeRecordId = null, extraConfirmations = [], resolution,
  } = args;
  if (!resolution) throw Error('evaluateWithResolution 需要传入预先求解的 resolution。');
  if (!Number.isFinite(u) || !Number.isFinite(v)) throw Error('点查坐标无效。');
  const fp = footprintFor(sampling, u, v, source);

  const base = {
    u, v, sampling,
    grid: {gx: fp.x, gy: fp.y},
    longitudeGrid: mod360(u * 360),       // 档案网格经度：零经线在接缝 u=0
    latitude: (0.5 - v) * 180,
    footprint: fp,
    compatibleCount: resolution.compatible.length,
    allInterpretationCount: resolution.allCount,
    excludedRecordId: excludeRecordId,
    trialConfirmationIds: extraConfirmations.map(r => r.id),
    resolution,
    blockers: [],
    cornerAudits: [],
    edgeAudits: [],
    colorable: [],
    color: null,
    status: STATUS.OK,
  };

  if (resolution.compatible.length === 0) {
    return {
      ...base,
      status: STATUS.CONTRADICTION,
      contradiction: contradictionReport(resolution),
      blockers: [{
        code: STATUS.CONTRADICTION,
        message: '没有能解释全部确认区的整轮解释。',
        rejectedCount: resolution.rejected.length,
      }],
    };
  }

  const exposureBlockers = [];
  const edgeBlockers = [];

  // 1) 参与判定的纹素：共同曝光 / 确认缺拍 / 实拍透明
  for (const corner of weightedCorners(fp)) {
    const alpha = sourceAlpha(source, corner);
    const missingRegion = [...confirmations, ...extraConfirmations]
      .find(r => r.status === 'missing' && regionContains(r, corner.col, corner.row, archive.width, archive.height));
    const consensus = texelConsensus(archive, resolution.compatible, corner.col, corner.row);
    const sourceRGBA = Array.from(source.data.slice(corner.index, corner.index + 4));
    const audit = {
      ...corner, alpha, sourceRGBA,
      missingRegionId: missingRegion?.id ?? null,
      missingRegionTrial: missingRegion?.trial === true,
      consensus,
    };
    base.cornerAudits.push(audit);

    if (missingRegion) {
      exposureBlockers.push({
        code: STATUS.CONFIRMED_MISSING,
        category: 'confirmation',
        texel: corner.key, col: corner.col, row: corner.row, weight: corner.weight,
        regionId: missingRegion.id, regionTrial: missingRegion.trial === true,
        message: `纹素 (列${corner.col},行${corner.row}) 位于编号缺拍区 ${missingRegion.id}。`,
      });
    } else if (alpha === 0) {
      exposureBlockers.push({
        code: STATUS.SHOT_TRANSPARENT,
        category: 'observed-alpha',
        texel: corner.key, col: corner.col, row: corner.row, weight: corner.weight,
        message: `原图源文件在参与纹素 (列${corner.col},行${corner.row}) 自身 alpha=0，属实拍透明。`,
      });
    } else if (!consensus.allExposed) {
      if (consensus.noneExposed) {
        exposureBlockers.push({
          code: STATUS.UNEXPOSED,
          category: 'consensus-gap',
          texel: corner.key, col: corner.col, row: corner.row, weight: corner.weight,
          blockingRecords: consensus.blockingRecords,
          message: `参与纹素 (列${corner.col},行${corner.row}) 在全部 ${consensus.total} 个相容解释中都未曝光。`,
        });
      } else {
        exposureBlockers.push({
          code: STATUS.DISAGREEMENT,
          category: 'interpretation',
          texel: corner.key, col: corner.col, row: corner.row, weight: corner.weight,
          exposedCount: consensus.exposedCount, total: consensus.total,
          blockingRecords: consensus.blockingRecords,
          exposingRecords: consensus.exposingRecords,
          message: `参与纹素 (列${corner.col},行${corner.row}) 仅在 ${consensus.exposedCount}/${consensus.total} 个相容解释中曝光。`,
        });
      }
    }
  }

  // 2) 实际越过的边：任一相容解释的所选记录禁止借色即阻挡
  for (const edge of fp.edges) {
    if (!edge.active) continue;
    const hits = [];
    for (const I of resolution.compatible) {
      const barrier = I.barrierByKey.get(edge.key);
      if (barrier) hits.push({interpretationId: I.id, versionId: I.versionId, ...barrier});
    }
    if (hits.length) {
      const audit = {edge, hits};
      base.edgeAudits.push(audit);
      const records = [...new Map(hits.map(h => [`${h.versionId}/${h.bandId}/${h.recordId}`, h])).values()];
      edgeBlockers.push({
        code: STATUS.EDGE_BLOCKED,
        category: 'edge-barrier',
        edgeKey: edge.key, axis: edge.axis, at: edge.at,
        between: edge.between,
        records,
        message: `取色越过 ${edge.axis === 'v' ? '纵向（经度）' : '横向（纬度）'}边 ${edge.key}，有 ${records.length} 份相容停扫记录禁止跨边借色：${records.map(r => r.recordId).join('、')}。`,
      });
    }
  }

  base.blockers = [...exposureBlockers, ...edgeBlockers];

  // 3) 状态归类：曝光类原因优先于边策略；每类都保留全部证据
  if (exposureBlockers.length) {
    exposureBlockers.sort((a, b) => CLASS_PRIORITY[a.code] - CLASS_PRIORITY[b.code]);
    base.status = exposureBlockers[0].code;
  } else if (edgeBlockers.length) {
    base.status = STATUS.EDGE_BLOCKED;
  } else {
    base.status = STATUS.OK;
  }

  // 4) 找一个能照常取色的整轮解释（分歧点的关键出口；没有则明确为空）
  base.colorable = resolution.compatible
    .map(I => {
      const check = canColorNormally(I, fp, source);
      return {
        interpretationId: I.id, versionId: I.versionId, versionLabel: I.versionLabel,
        picks: {...I.picks}, ok: check.ok, reason: check.reason ?? null, detail: check,
      };
    })
    .filter(c => c.ok);
  base.colorableCount = base.colorable.length;

  // 5) 仅在判定可取色时按与实际成像一致的采样器取色
  if (base.status === STATUS.OK) {
    const out = new Uint8ClampedArray(4);
    if (sampling === 'nearest') nearest(source, u, v, out, 0);
    else bilinear(source, u, v, out, 0);
    base.color = [out[0], out[1], out[2], out[3]];
  }
  return base;
}

function mod360(n) {
  return ((n % 360) + 360) % 360;
}

// 便捷：把点查结果转成修复人员可读的中文要点（CLI/面板共用）。
export function auditSummary(audit) {
  const meta = STATUS_META[audit.status];
  const lines = [`落点 u=${audit.u.toFixed(5)} v=${audit.v.toFixed(5)} · 网格经度 ${audit.longitudeGrid.toFixed(2)}° · 纬度 ${audit.latitude.toFixed(2)}°`,
    `判定：${meta.label}（相容解释 ${audit.compatibleCount}/${audit.allInterpretationCount}）`];
  for (const b of audit.blockers) lines.push(`- 阻挡：${b.message}`);
  if (audit.status === STATUS.CONTRADICTION && audit.contradiction) {
    for (const clash of audit.contradiction.directClashes)
      lines.push(`- 证据冲突：${clash.regionA}(${clash.statusA}) 与 ${clash.regionB}(${clash.statusB}) 重叠 ${clash.count} 个纹素。`);
  }
  if (audit.colorableCount) lines.push(`可照常取色的整轮解释 ${audit.colorableCount} 个，例如：${audit.colorable[0].interpretationId}`);
  else if (audit.status !== STATUS.OK) lines.push('不存在能照常取色的相容整轮解释。');
  return lines.join('\n');
}
