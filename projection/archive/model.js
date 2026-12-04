// 扫描档案模型与整轮解释求解。
//
// 层级：档案版本(ArchiveVersion) -> 扫描带(ScanBand) -> 停扫记录(StopRecord)。
// 一个“整轮解释”(Interpretation) 是：选定一个档案版本，并为该版本的每条扫描带
// 各选定一份停扫记录。每条记录给出：
//   coverage  : 该记录认为已实拍的纹素矩形（并集，列范围可跨零经线）
//   barriers  : 该记录声明的、平滑取色不得越过的起止/停扫边（网格边坐标）
// 馆方编号确认区(Confirmation) 是硬证据；能满足全部确认区的整轮解释称为相容解释。
import {mod} from '../angle.js';
import {edgeKey, regionTexels, texelKey} from './geometry.js';

export const CONFIRM_EXPOSED = 'exposed';
export const CONFIRM_MISSING = 'missing';

export function createArchive(archive) {
  const {width, height, versions} = archive ?? {};
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0)
    throw Error('档案网格需要已知的整数宽高。');
  if (!Array.isArray(versions) || versions.length === 0) throw Error('档案至少包含一个档案版本。');
  const versionIds = new Set();
  for (const version of versions) {
    if (!version.id || versionIds.has(version.id)) throw Error('档案版本编号重复或缺失。');
    versionIds.add(version.id);
    if (!Array.isArray(version.bands) || version.bands.length === 0)
      throw Error(`版本 ${version.id} 缺少扫描带。`);
    const bandIds = new Set();
    for (const band of version.bands) {
      if (!band.id || bandIds.has(band.id)) throw Error(`版本 ${version.id} 的扫描带编号重复。`);
      bandIds.add(band.id);
      if (!Array.isArray(band.records) || band.records.length === 0)
        throw Error(`扫描带 ${band.id} 至少需要一份停扫记录。`);
      const recordIds = new Set();
      for (const record of band.records) {
        if (!record.id || recordIds.has(record.id)) throw Error(`扫描带 ${band.id} 的停扫记录编号重复。`);
        recordIds.add(record.id);
        if (!Array.isArray(record.coverage)) throw Error(`记录 ${record.id} 缺少 coverage。`);
        for (const rect of record.coverage) validateRect(rect, width, height, record.id);
        for (const edge of record.barriers ?? []) validateEdge(edge, record.id);
      }
    }
  }
  return {width, height, versions};
}

function validateRect(rect, width, height, recordId) {
  const [c0, c1] = rect.columns ?? [];
  const [r0, r1] = rect.rows ?? [];
  if (![c0, c1, r0, r1].every(Number.isInteger)) throw Error(`记录 ${recordId} 的覆盖矩形坐标必须为整数。`);
  if (r0 < 0 || r1 >= height || r0 > r1) throw Error(`记录 ${recordId} 的覆盖行超出网格。`);
  const wraps = rect.wrap === true || c0 > c1;
  if (!wraps && (c0 < 0 || c1 >= width || c0 > c1)) throw Error(`记录 ${recordId} 的覆盖列超出网格。`);
  if (wraps && (c0 < 0 || c1 < 0 || c0 >= width || c1 >= width))
    throw Error(`记录 ${recordId} 的跨接缝列范围端点越界。`);
}

function validateEdge(edge, recordId) {
  if (!edge || !['v', 'h'].includes(edge.axis ?? 'v') || !Number.isFinite(edge.at))
    throw Error(`记录 ${recordId} 的阻挡边无效。`);
}

export function createConfirmation(region) {
  if (!region?.id) throw Error('编号纹素区需要编号。');
  if (![CONFIRM_EXPOSED, CONFIRM_MISSING].includes(region.status))
    throw Error(`编号区 ${region.id} 的确认状态必须是 exposed 或 missing。`);
  return {note: '', trial: false, ...region};
}

function cartesian(groups) {
  return groups.reduce((acc, group) => acc.flatMap(prefix => group.map(item => [...prefix, item])), [[]]);
}

// 枚举全部整轮解释（版本 × 各带记录选择），并预计算曝光集合与阻挡边表。
export function enumerateInterpretations(archive) {
  const {width, height, versions} = archive;
  const interpretations = [];
  for (const version of versions) {
    const groups = version.bands.map(band =>
      band.records.map(record => ({band, record})));
    for (const combo of cartesian(groups)) {
      const picks = {};
      const pickRecords = {};
      const exposed = new Set();
      const barriers = [];
      for (const {band, record} of combo) {
        picks[band.id] = record.id;
        pickRecords[band.id] = record;
        for (const rect of record.coverage) {
          const regionLike = {id: record.id, columns: rect.columns, rows: rect.rows, wrap: rect.wrap};
          for (const [c, r] of regionTexels(regionLike, width, height)) exposed.add(texelKey(c, r));
        }
        for (const edge of record.barriers ?? []) {
          const axis = edge.axis ?? 'v';
          barriers.push({
            key: edgeKey(axis, edge.at, width, height),
            axis, at: edge.at, kind: edge.kind ?? 'stop',
            label: edge.label ?? record.label ?? record.id,
            recordId: record.id, bandId: band.id, versionId: version.id,
          });
        }
      }
      interpretations.push({
        id: `${version.id}::${version.bands.map(b => picks[b.id]).join('|')}`,
        versionId: version.id, versionLabel: version.label ?? version.id,
        picks, pickRecords, exposed, barriers,
        barrierByKey: new Map(barriers.map(b => [b.key, b])),
      });
    }
  }
  return interpretations;
}

export function bandAtRow(archive, row) {
  for (const version of archive.versions) {
    for (const band of version.bands) {
      const [r0, r1] = band.rows ?? [0, archive.height - 1];
      if (row >= r0 && row <= r1) return {versionId: version.id, band};
    }
  }
  return null;
}

// 直接判定（col 需已环绕到 [0,width)）
export const exposesTexel = (interpretation, col, row) =>
  interpretation.exposed.has(texelKey(col, row));

// 求解相容解释。options.excludeRecordId：点查中临时排除的一份停扫记录；
// options.extraConfirmations：点查中“试新增”的确认区（不写入正式证据）。
export function resolveInterpretations(archive, confirmations, options = {}) {
  const all = enumerateInterpretations(archive);
  const excluded = new Set(options.excludeRecordId ? [options.excludeRecordId] : []);
  const evidence = [
    ...(confirmations ?? []).map(r => ({...r, trial: r.trial === true})),
    ...(options.extraConfirmations ?? []).map(r => ({...r, trial: true})),
  ];
  const compatible = [];
  const rejected = [];
  for (const interpretation of all) {
    const usedExcluded = Object.values(interpretation.picks).find(id => excluded.has(id));
    if (usedExcluded) {
      rejected.push({interpretation, reasons: [{code: 'record-temporarily-excluded', recordId: usedExcluded}]});
      continue;
    }
    const reasons = [];
    for (const region of evidence) {
      const texels = regionTexels(region, archive.width, archive.height);
      if (region.status === CONFIRM_EXPOSED) {
        const violated = texels.filter(([c, r]) => !interpretation.exposed.has(texelKey(c, r)));
        if (violated.length) {
          reasons.push({
            code: 'exposed-region-violated', regionId: region.id, regionTrial: region.trial === true,
            count: violated.length, sampleTexels: violated.slice(0, 6),
            blockingRecords: recordsThatDoNotExpose(archive, interpretation, violated),
          });
        }
      } else {
        const violated = texels.filter(([c, r]) => interpretation.exposed.has(texelKey(c, r)));
        if (violated.length) {
          reasons.push({
            code: 'missing-region-violated', regionId: region.id, regionTrial: region.trial === true,
            count: violated.length, sampleTexels: violated.slice(0, 6),
            exposingRecords: recordsThatExpose(archive, interpretation, violated),
          });
        }
      }
    }
    if (reasons.length) rejected.push({interpretation, reasons});
    else compatible.push(interpretation);
  }
  return {archive, evidence, allCount: all.length, compatible, rejected};
}

// 对一组纹素，找出在该解释中负责其所在带的记录（按行归属带），用于审计归因。
function recordsThatDoNotExpose(archive, interpretation, texels) {
  return attributeTexels(archive, interpretation, texels, (I, c, r) => !I.exposed.has(texelKey(c, r)));
}
function recordsThatExpose(archive, interpretation, texels) {
  return attributeTexels(archive, interpretation, texels, (I, c, r) => I.exposed.has(texelKey(c, r)));
}
function attributeTexels(archive, interpretation, texels, predicate) {
  const found = new Map();
  for (const [c, r] of texels) {
    if (!predicate(interpretation, c, r)) continue;
    const owner = bandAtRow(archive, r);
    if (!owner) {
      found.set('__outside__', {versionId: interpretation.versionId, bandId: null, recordId: null});
      continue;
    }
    const recordId = interpretation.picks[owner.band.id];
    const key = `${interpretation.versionId}/${owner.band.id}/${recordId}`;
    if (!found.has(key)) found.set(key, {versionId: interpretation.versionId, bandId: owner.band.id, recordId});
  }
  return [...found.values()];
}

// 无相容解释时，把矛盾证据整理成可展示的结构。
export function contradictionReport(resolution) {
  const {evidence, rejected, compatible} = resolution;
  if (compatible.length > 0) return null;
  const byRegion = new Map();
  for (const entry of rejected) {
    for (const reason of entry.reasons) {
      if (!reason.regionId) continue;
      if (!byRegion.has(reason.regionId)) {
        const region = evidence.find(r => r.id === reason.regionId);
        byRegion.set(reason.regionId, {
          regionId: reason.regionId, status: region?.status ?? 'unknown',
          columns: region?.columns ?? null, rows: region?.rows ?? null,
          trial: reason.regionTrial === true,
          violations: [],
        });
      }
      const bucket = byRegion.get(reason.regionId);
      bucket.violations.push({
        interpretationId: entry.interpretation.id,
        versionId: entry.interpretation.versionId,
        reasonCode: reason.code, count: reason.count,
        sampleTexels: reason.sampleTexels ?? [],
        records: reason.blockingRecords ?? reason.exposingRecords ?? [],
      });
    }
  }
  // 两两证据冲突（同一纹素被一个确认区要求曝光、另一个要求缺拍）
  const directClashes = [];
  for (let a = 0; a < evidence.length; a++) {
    for (let b = a + 1; b < evidence.length; b++) {
      const ra = evidence[a], rb = evidence[b];
      if (ra.status === rb.status) continue;
      const ta = new Set(regionTexels(ra, resolution.archive.width, resolution.archive.height).map(([c, r]) => texelKey(c, r)));
      const clash = regionTexels(rb, resolution.archive.width, resolution.archive.height)
        .filter(([c, r]) => ta.has(texelKey(c, r)));
      if (clash.length) directClashes.push({
        regionA: ra.id, statusA: ra.status, regionB: rb.id, statusB: rb.status,
        count: clash.length, sampleTexels: clash.slice(0, 8),
      });
    }
  }
  return {regions: [...byRegion.values()], directClashes};
}
