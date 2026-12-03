// 竖版重排浏览器交互：任务 JSON -> 求解 -> 透明留边渲染 -> 点查 -> PNG/交接记录。
// 与 Node 侧共用 projection/portrait/* 的同一套几何、求解、渲染与记录逻辑。
import {fixtureJob, fixturePanorama} from '../projection/portrait/fixture.js';
import {solvePortrait} from '../projection/portrait/solver.js';
import {renderPortrait, renderPreview, probePortrait} from '../projection/portrait/render.js';
import {exportSession, openSession} from '../projection/portrait/record.js';
import {deliver} from './download.js';

export function portraitApp({$}) {
  const state = {source: fixturePanorama(), job: fixtureJob(), result: null, rendered: null};
  const jobBox = $('portrait-job');
  const canvas = $('portrait-canvas');
  const status = $('portrait-status');
  jobBox.value = JSON.stringify(state.job, null, 2);

  function paint() {
    if (!state.rendered) return;
    canvas.width = state.rendered.width;
    canvas.height = state.rendered.height;
    canvas.getContext('2d').putImageData(
      new ImageData(state.rendered.pixels, state.rendered.width, state.rendered.height), 0, 0);
  }

  function run() {
    try {
      state.job = JSON.parse(jobBox.value);
      state.result = solvePortrait(state.job, {vfovSteps: 60});
      const r = state.result;
      if (!r.feasible && r.selected === null) {
        const bad = r.sheets.find(s => !s.feasible);
        const who = bad?.limitingRegions?.[0]?.id ?? '未知区域';
        status.textContent = `无可行工艺单；${bad?.sheetId} 即使放开变焦也不能保齐，限制区域：${who}。`;
        state.rendered = null;
        return;
      }
      state.rendered = renderPreview(state.source, r.job, r.selected, r.winner, 520);
      const w = r.winner;
      status.textContent =
        `选定 ${r.selected}：垂直视场 ${w.verticalFov.toFixed(2)}°，主点偏差 ${w.mainPointError.toFixed(1)}px，` +
        `视场差 ${w.verticalFovDelta.toFixed(2)}°，光轴转动 ${w.axisRotation.toFixed(2)}°。`;
      paint();
    } catch (e) {
      status.textContent = e.message;
    }
  }

  canvas.onclick = event => {
    if (!state.result || !state.rendered) return;
    const box = canvas.getBoundingClientRect();
    const x = Math.floor((event.clientX - box.left) / box.width * state.rendered.width);
    const y = Math.floor((event.clientY - box.top) / box.height * state.rendered.height);
    // 预览坐标换算回整张竖版成品像素后点查。
    const full = state.result.job.portrait;
    const cx = Math.round(x / state.rendered.width * full.width);
    const cy = Math.round(y / state.rendered.height * full.height);
    const p = probePortrait(state.source, state.result.job, state.result.selected, state.result.winner, cx, cy);
    status.textContent = p.zone === 'margin'
      ? `成品 (${cx},${cy})：透明留边，不回查源图。`
      : `成品 (${cx},${cy})：内容区 → 源列 ${p.sourceColumn}、源行 ${p.sourceRow}（经度 ${p.longitude.toFixed(1)}°）。`;
  };

  $('portrait-run').onclick = run;
  $('portrait-reset').onclick = () => {
    state.source = fixturePanorama(); state.job = fixtureJob();
    jobBox.value = JSON.stringify(state.job, null, 2); run();
  };
  $('portrait-png').onclick = () => {
    if (!state.result) return;
    // 用全尺寸离线画布导出，保证 PNG 与点查共用同一照片位置。
    const full = renderPortrait(state.source, state.result.job, state.result.selected, state.result.winner);
    const c = document.createElement('canvas');
    c.width = full.width; c.height = full.height;
    c.getContext('2d').putImageData(new ImageData(full.pixels, full.width, full.height), 0, 0);
    c.toBlob(blob => blob && deliver(blob, 'portrait.png'));
  };
  $('portrait-record').onclick = () => {
    if (!state.result) return;
    deliver(new Blob([exportSession(state.result, state.source)], {type: 'application/json'}), 'portrait-session.json');
  };
  $('portrait-reopen').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const reopened = openSession(await file.text());
      state.job = {
        portrait: reopened.job.portrait, target: reopened.job.target, sampling: reopened.job.sampling,
        landscape: reopened.job.landscape,
        sheets: reopened.job.sheets.map(s => ({id: s.id, margins: s.margins, verticalFov: s.verticalFov})),
      };
      jobBox.value = JSON.stringify(state.job, null, 2);
      run();
    } catch (err) { status.textContent = err.message; }
  };

  run();
}
