import {createPlan} from '../projection/plan.js';
import {describe} from '../projection/describe.js';
import {exportPlan} from '../projection/export-plan.js';
import {importImage} from './import.js';
import {sourceView} from './source-view.js';
import {overlay} from './overlay.js';
import {values} from './controls.js';
import {fraction} from './pointer.js';
import {draw} from './output.js';
import {deliver} from './download.js';
import {calibration} from './calibration.js';
import {ArchiveStudio} from './archive-studio.js';
import {renderArchivePanels} from './archive-panel.js';
import {drawSourceArchiveOverlay, drawOutputClassOverlay} from './archive-overlay.js';
import {DEMO_PROBES, createDemoEvidence} from '../projection/archive/demo-archive.js';
import {demoAnchors} from '../projection/demo.js';

const $ = id => document.getElementById(id);
const studio = new ArchiveStudio();
let source = studio.source;
let mark = calibration(demoAnchors);
let load = 0;

function currentPlan() {
  return createPlan(values($('settings')), mark.up ? mark.points : null, $('sampling').value);
}
function refreshCalibration() {
  overlay($('overlay'), mark.points, mark.up);
}
function sizeSourceOverlays() {
  $('overlay').width = $('source').width;
  $('overlay').height = $('source').height;
  $('archive-overlay').width = $('source').width;
  $('archive-overlay').height = $('source').height;
}
function renderApprovedOutput() {
  const approved = studio.approved;
  if (!approved) return;
  draw($('output'), approved.plate);
  drawOutputClassOverlay($('output-overlay'), approved.plate, studio.classOverlay);
}
function renderDraftCanvas() {
  const canvas = $('draft');
  if (studio.draft?.plate) {
    draw(canvas, studio.draft.plate);
    return;
  }
  canvas.width = 480;
  canvas.height = 240;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1b303e';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ff8a7a';
  ctx.font = '16px system-ui,sans-serif';
  ctx.fillText('证据矛盾：没有相容整轮解释，工作稿无法生成。', 16, 40);
  ctx.fillStyle = '#b8c7cf';
  ctx.font = '13px system-ui,sans-serif';
  ctx.fillText('请撤销冲突确认或补充馆方证据；上方已批准成片保持不变。', 16, 68);
}
function syncArchive() {
  renderArchivePanels(studio);
  drawSourceArchiveOverlay($('archive-overlay'), studio);
  renderDraftCanvas();
  if (studio.approved) drawOutputClassOverlay($('output-overlay'), studio.approved.plate, studio.classOverlay);
}
studio.onChange(syncArchive);

function recomputeDraft() {
  try {
    studio.computeDraft(currentPlan(), source);
    $('status').textContent = studio.draft.mode === 'contradiction'
      ? '当前证据无相容解释，已保留上次批准成片。'
      : '工作稿已更新；核对分类后点击「正式批准新成片」。';
  } catch (error) {
    $('status').textContent = error.message;
  }
}

function loadDemoArchive() {
  ++load;
  source = studio.archiveSource;
  studio.evidence = createDemoEvidence();
  studio.probe = null;
  sourceView($('source'), source);
  sizeSourceOverlays();
  mark = calibration(demoAnchors);
  refreshCalibration();
  studio.computeDraft(currentPlan(), source);
  studio.approve();
  renderApprovedOutput();
  syncArchive();
  $('probe').textContent = '已恢复内置穹顶扫描档案与初始确认区，基线成片已批准。';
  $('status').textContent = '已恢复示例档案（含跨接缝核对点 A/B/C/D）。';
}

// ---- 源图标定（原有流程） ----
$('overlay').onclick = e => {
  try {
    mark.add(fraction($('overlay'), e));
    refreshCalibration();
    recomputeDraft();
  } catch (error) {
    $('status').textContent = error.message;
  }
};
$('reset').onclick = () => {
  mark = calibration();
  refreshCalibration();
  recomputeDraft();
};
$('upload').onchange = async e => {
  const id = ++load;
  try {
    const image = await importImage(e.target.files[0]);
    if (id !== load) return;
    source = image;
    sourceView($('source'), source);
    sizeSourceOverlays();
    mark = calibration([]);
    refreshCalibration();
    recomputeDraft();
    $('probe').textContent = '已导入外部源图；档案点查核对点仍使用内置 720×360 已知网格。';
  } catch (error) {
    if (id === load) $('status').textContent = error.message;
  }
};
$('demo').onclick = loadDemoArchive;

// ---- 取景工作稿 ----
$('settings').onsubmit = e => {
  e.preventDefault();
  recomputeDraft();
};
$('settings').oninput = () => {
  $('status').textContent = '视角已修改，请点击「生成工作稿」。';
};
$('seam-preset').onclick = () => {
  const form = $('settings');
  form.elements.namedItem('yaw').value = 180;
  form.elements.namedItem('pitch').value = 24.75;
  form.elements.namedItem('fov').value = 84;
  form.elements.namedItem('width').value = 640;
  form.elements.namedItem('height').value = 360;
  $('sampling').value = 'bilinear';
  mark = calibration();
  refreshCalibration();
  recomputeDraft();
  $('status').textContent = '工作稿已对准跨接缝核对带（核对点 B 所在纬度）；可点 A/B 核对点查看判定，或批准后在成片上查看分类着色。';
};
$('class-toggle').onchange = e => {
  studio.classOverlay = e.target.checked;
  if (studio.approved) drawOutputClassOverlay($('output-overlay'), studio.approved.plate, studio.classOverlay);
};
$('edge-toggle').onchange = e => {
  studio.edgeOverlay = e.target.checked;
  drawSourceArchiveOverlay($('archive-overlay'), studio);
};

// ---- 正式编号区提交 ----
$('region-form').onsubmit = e => {
  e.preventDefault();
  const form = e.target;
  try {
    studio.addEvidence({
      id: form.elements.namedItem('rid').value,
      status: form.elements.namedItem('status').value,
      c0: form.elements.namedItem('c0').valueAsNumber,
      c1: form.elements.namedItem('c1').valueAsNumber,
      r0: form.elements.namedItem('r0').valueAsNumber,
      r1: form.elements.namedItem('r1').valueAsNumber,
      wrap: form.elements.namedItem('wrap').checked,
    });
    form.elements.namedItem('rid').value = '';
    recomputeDraft();
  } catch (error) {
    $('status').textContent = error.message;
  }
};

// ---- 面板事件委托 ----
$('evidence-list').addEventListener('click', e => {
  const btn = e.target.closest('[data-action="remove-evidence"]');
  if (!btn) return;
  studio.removeEvidence(btn.dataset.id);
  recomputeDraft();
});
$('approval-bar').addEventListener('click', e => {
  const btn = e.target.closest('[data-action="approve"]');
  if (!btn || btn.disabled) return;
  try {
    studio.approve();
    renderApprovedOutput();
    $('png').disabled = false;
    $('record').disabled = false;
    $('status').textContent = '已正式批准新成片；PNG 与视角记录 JSON 已指向该批准版本。';
  } catch (error) {
    $('status').textContent = error.message;
  }
});
$('archive-banner').addEventListener('click', e => {
  if (e.target.closest('[data-action="undo-contradiction"]')) {
    studio.removeContradictionDemo();
    recomputeDraft();
  }
});
$('contradiction-demo').onclick = () => {
  studio.addContradictionDemo();
  recomputeDraft();
};
$('contradiction-undo').onclick = () => {
  studio.removeContradictionDemo();
  recomputeDraft();
};
$('pointcheck').addEventListener('change', e => {
  if (e.target.matches('[data-trial-exclude]')) studio.setTrialExclusion(e.target.value);
});
$('pointcheck').addEventListener('click', e => {
  const removeTrial = e.target.closest('[data-action="remove-trial"]');
  if (removeTrial) studio.removeTrialConfirmation(removeTrial.dataset.id);
});
$('pointcheck').addEventListener('submit', e => {
  const form = e.target.closest('form[data-trial-form]');
  if (!form) return;
  e.preventDefault();
  const f = form.elements;
  try {
    studio.addTrialConfirmation({
      id: f.namedItem('tid').value,
      status: f.namedItem('tstatus').value,
      c0: f.namedItem('tc0').valueAsNumber,
      c1: f.namedItem('tc1').valueAsNumber,
      r0: f.namedItem('tr0').valueAsNumber,
      r1: f.namedItem('tr1').valueAsNumber,
      wrap: f.namedItem('twrap').checked,
    });
    f.namedItem('tid').value = '';
  } catch (error) {
    $('status').textContent = error.message;
  }
});

// ---- 跨接缝核对点 ----
for (const spec of DEMO_PROBES) {
  const button = $(spec.button);
  if (!button) continue;
  button.onclick = () => {
    studio.runProbeUV(spec.u, spec.v, {title: spec.title, specId: spec.id}, 'bilinear', studio.archiveSource);
    $('probe').textContent = `核对点 ${spec.id}：${spec.title}，完整判定见右侧点查卡片。`;
    $('pointcheck').scrollIntoView({behavior: 'smooth', block: 'nearest'});
  };
}

// ---- 点击已批准成片做点查 ----
$('output').onclick = e => {
  const approved = studio.approved;
  if (!approved) return;
  const [fx, fy] = fraction($('output'), e);
  const px = Math.min(approved.plate.width - 1, Math.max(0, Math.floor(fx * approved.plate.width)));
  const py = Math.min(approved.plate.height - 1, Math.max(0, Math.floor(fy * approved.plate.height)));
  const d = describe(approved.plan, approved.source, px, py);
  $('probe').textContent = `源列 ${d.column} · 源行 ${d.row} · 经度 ${d.longitude.toFixed(2)}° · 纬度 ${d.latitude.toFixed(2)}° — 点查依据见档案卡片`;
  if (approved.mode === 'gated') {
    studio.runProbeFromOutput(px, py, approved.plan, approved.source);
  }
};

// ---- 下载：始终导出最近批准版本 ----
$('png').onclick = () => $('output').toBlob(blob => {
  if (blob) deliver(blob, 'dome-approved-plate.png');
});
$('record').onclick = () => deliver(
  new Blob([exportPlan(studio.approved.plan, studio.approved.source, studio.exportDetail())], {type: 'application/json'}),
  'dome-view-record.json',
);

// ---- 首屏：示例源图 + 示例标定 + 初始批准基线 ----
sourceView($('source'), source);
sizeSourceOverlays();
refreshCalibration();
studio.computeDraft(currentPlan(), source);
studio.approve();
renderApprovedOutput();
syncArchive();
$('png').disabled = $('record').disabled = false;
$('status').textContent = '已加载内置示例与档案基线；修改取景或确认区后生成工作稿，正式批准才更新成片。';
