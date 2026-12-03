// 交接记录：
// - version 2 记录可完整重开本次竖版调整（任务、各工艺单求解结果、选定方案）。
// - 内嵌 legacy（version 1 同构）块，可独立恢复批准横图及其取样方式；
//   旧横图记录本身仍是合法 v1，可被既有导出/打开流程照常读取。
import {normalizeJob} from './framing.js';

export function exportSession(result, source) {
  const {job, winner, selected, sheets} = result;
  const legacy = {
    version: 1,
    projection: 'rectilinear',
    source: {width: source.width, height: source.height},
    view: {
      yaw: job.landscape.view.yaw,
      pitch: job.landscape.view.pitch,
      fov: job.landscape.view.horizontalFov,
      width: job.landscape.width,
      height: job.landscape.height,
    },
    anchors: null,
    sourceUp: job.landscape.frameUp,
    sampling: job.landscape.sampling,
  };
  const session = {
    version: 2,
    kind: 'portrait-reorder',
    source: {width: source.width, height: source.height},
    sampling: job.sampling,
    portrait: job.portrait,
    target: job.target,
    landscape: {
      width: job.landscape.width,
      height: job.landscape.height,
      view: job.landscape.view,
      verticalFov: job.landscape.verticalFov,
      frameUp: job.landscape.frameUp,
      sampling: job.landscape.sampling,
      visualPoint: job.landscape.visualPoint,
      regions: job.landscape.regions,
    },
    sheets: job.sheets.map(sheet => ({
      id: sheet.id,
      margins: sheet.margins,
      photo: sheet.photo,
      verticalFov: sheet.verticalFov,
    })),
    outcome: {
      selected,
      winner,
      reports: sheets.map(r => ({
        sheetId: r.sheetId,
        feasible: r.feasible,
        hardImpossible: r.hardImpossible,
        best: r.best,
        limitingRegions: r.limitingRegions,
        spanCapacity: r.spanCapacity,
        candidatesTried: r.candidatesTried,
      })),
    },
    legacy,
  };
  return JSON.stringify(session, null, 2) + '\n';
}

// 重开竖版调整：重建 normalizeJob 所需的原始任务，并附带上次结果。
export function openSession(text) {
  const data = JSON.parse(text);
  if (data.version !== 2 || data.kind !== 'portrait-reorder') throw Error('不是竖版调整记录（version 2）。');
  const job = normalizeJob({
    portrait: data.portrait,
    target: data.target,
    sampling: data.sampling,
    landscape: data.landscape,
    sheets: data.sheets.map(s => ({id: s.id, margins: s.margins, verticalFov: s.verticalFov})),
  });
  return {job, outcome: data.outcome, legacy: data.legacy, source: data.source};
}

// 独立恢复批准横图：返回与 v1 exportPlan 同构的记录（旧横图记录照常打开）。
export function extractLegacy(text) {
  const data = JSON.parse(text);
  if (data.version === 1) return data;
  if (data.version === 2 && data.legacy) return data.legacy;
  throw Error('无法识别的记录版本。');
}
