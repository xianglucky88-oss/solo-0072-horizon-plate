import {demo, demoAnchors} from '../projection/demo.js';
import {createPlan} from '../projection/plan.js';
import {project} from '../projection/project.js';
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
import {
  normalizeMask,
  createPublicRecord,
  parsePublicRecord,
  verifyRecordSource,
  compileRecordMask
} from '../projection/mask-record.js';
import {projectPublic} from '../projection/public-render.js';
import {publicDescribe, formatPublicProbe} from '../projection/public-probe.js';
import {
  createDraft,
  addDraftPoint,
  closeActiveLoop,
  undoDraft,
  clearDraft,
  draftMask,
  isDraftComplete
} from './mask-editor.js';
import {drawMaskOverlay} from './mask-draw.js';

const $ = id => document.getElementById(id);
const toolNames = {
  calibrate: '校平点',
  outer: '画外圈（球面短弧）',
  hole: '画跨缝孔（球面短弧）',
  confirm: '遮区一侧确认点'
};

let source;
let mark;
let plan;
let load = 0;
let draft = createDraft();
let uiTool = 'calibrate';
let previewMode = 'internal';
let recordSession = null;
let pendingRecordText = null;
let publicCoverage = null;

function dirty() {
  $('png').disabled = $('record').disabled = $('public-record').disabled = true;
  $('probe').textContent = '';
}

function enableExports() {
  $('png').disabled = false;
  $('record').disabled = false;
  $('public-record').disabled = false;
}

function refreshOverlay() {
  overlay($('overlay'), mark.points, mark.up);
  drawMaskOverlay($('overlay'), draft, recordSession?.mask ?? null);
  $('tool-hint').textContent = recordSession
    ? '记录已锁定：仍可校平、换视角或采样，遮挡边界与颜色不可被编辑轮廓替换'
    : `当前工具：${toolNames[uiTool] ?? uiTool}`;
  document.querySelectorAll('[data-tool]').forEach(button => {
    button.classList.toggle('active', button.dataset.tool === uiTool);
    button.disabled = Boolean(recordSession) && button.dataset.tool !== 'calibrate';
  });
  $('mode-internal').classList.toggle('active', previewMode === 'internal' && !recordSession);
  $('mode-public').classList.toggle('active', previewMode === 'public' || Boolean(recordSession));
  $('mode-internal').disabled = Boolean(recordSession);
  $('mode-public').disabled = Boolean(recordSession);
  $('mask-color').disabled = Boolean(recordSession);
  for (const id of ['mask-close', 'mask-undo', 'mask-clear']) {
    $(id).disabled = Boolean(recordSession);
  }
  $('record-close').hidden = !recordSession;
}

function render() {
  dirty();
  let nextPlan;
  try {
    nextPlan = createPlan(
      values($('settings')),
      mark.up ? mark.points : null,
      $('sampling').value
    );
  } catch (error) {
    $('status').textContent = error.message;
    return false;
  }

  try {
    if (recordSession) {
      const image = projectPublic(
        source, nextPlan, recordSession.compiled, recordSession.coverage ?? undefined
      );
      recordSession.coverage = image.coverage;
      publicCoverage = image.coverage;
      plan = nextPlan;
      draw($('output'), image);
      enableExports();
      $('status').textContent = '已按交接记录签出的遮挡边界与颜色重切；记录轮廓不会被内部草稿替换。';
      return true;
    }

    if (previewMode === 'public') {
      const mask = normalizeMask(draftMask(draft));
      const image = projectPublic(source, nextPlan, mask);
      publicCoverage = image.coverage;
      plan = nextPlan;
      draw($('output'), image);
      enableExports();
      $('status').textContent = '已生成公开成片：任一有效采样贡献触及遮盖纹素的像素均使用指定遮挡色。';
      return true;
    }

    const image = project(source, nextPlan);
    publicCoverage = null;
    plan = nextPlan;
    draw($('output'), image);
    enableExports();
    $('status').textContent = mark.up
      ? '已校平并生成内部预览'
      : mark.points.length
        ? '仅有一个标记，当前按原朝向取景'
        : '按原朝向生成内部预览';
    return true;
  } catch (error) {
    $('status').textContent = error.message;
    return false;
  }
}

async function activateRecord(text, {populate = true} = {}) {
  const record = parsePublicRecord(text);
  if (!(await verifyRecordSource(record, source))) {
    throw Error('交接记录与当前源图不符：投影尺寸或源图像素校验不一致，不能更新最后可公开的成片。');
  }
  const compiled = compileRecordMask(record);
  recordSession = {text, record, mask: record.mask, compiled, coverage: null};
  pendingRecordText = text;

  if (populate) {
    const view = record.view ?? {};
    for (const key of ['yaw', 'pitch', 'fov', 'width', 'height']) {
      if (Number.isFinite(view[key])) {
        $('settings').elements.namedItem(key).value = view[key];
      }
    }
    $('sampling').value = record.sampling === 'nearest' ? 'nearest' : 'bilinear';
    mark = calibration(record.anchors ?? []);
  }
  previewMode = 'public';
  uiTool = 'calibrate';
  refreshOverlay();
  if (!render()) throw new Error($('status').textContent || '交接记录重切失败。');
  $('mask-status').textContent =
    `公开记录已重开并锁定：外圈 ${record.mask.outer.length} 点、孔 ${record.mask.holes.length} 个；` +
    '可在同一源图换视角、改采样或校平后重切。';
  return recordSession;
}

async function replace(image, points) {
  source = image;
  mark = calibration(points);
  sourceView($('source'), source);
  $('overlay').width = $('source').width;
  $('overlay').height = $('source').height;
  refreshOverlay();

  if (pendingRecordText) {
    try {
      await activateRecord(pendingRecordText, {populate: true});
      return;
    } catch (error) {
      $('status').textContent = error.message;
    }
  }
  render();
}

$('overlay').onclick = event => {
  try {
    const [u, v] = fraction($('overlay'), event);
    if (!recordSession && uiTool === 'confirm') {
      addDraftPoint(draft, u, v, 'confirm');
      refreshOverlay();
      if (isDraftComplete(draft)) {
        previewMode = 'public';
        refreshOverlay();
        render();
        $('mask-status').textContent = '外圈、孔和确认点已齐全，已生成公开成片；可切回内部预览核对。';
      } else {
        $('mask-status').textContent = '确认点已标记；还需要至少一个有效外圈。';
      }
      return;
    }
    if (!recordSession && (uiTool === 'outer' || uiTool === 'hole')) {
      addDraftPoint(draft, u, v, uiTool);
      refreshOverlay();
      return;
    }
    mark.add([u, v]);
    refreshOverlay();
    render();
  } catch (error) {
    $('status').textContent = error.message;
  }
};

document.querySelectorAll('[data-tool]').forEach(button => {
  button.onclick = () => {
    if (recordSession && button.dataset.tool !== 'calibrate') return;
    uiTool = button.dataset.tool;
    refreshOverlay();
    if (uiTool !== 'calibrate') {
      $('mask-status').textContent = uiTool === 'confirm'
        ? '请点击遮区一侧的位置作为确认点。'
        : `依次点击${uiTool === 'outer' ? '外圈' : '孔'}顶点，完成后点击“闭合当前轮廓”；跨缝边会自动按球面短弧连接。`;
    }
  };
});

$('mask-color').oninput = event => {
  draft.colorHex = event.target.value;
  refreshOverlay();
  if (previewMode === 'public' && isDraftComplete(draft)) render();
};

$('mask-close').onclick = () => {
  try {
    closeActiveLoop(draft);
    refreshOverlay();
    if (isDraftComplete(draft)) {
      previewMode = 'public';
      refreshOverlay();
      render();
      $('mask-status').textContent = '遮挡边界、孔和确认点有效，已生成公开成片；可切回内部预览核对原画读数。';
    } else {
      $('mask-status').textContent = '轮廓已闭合。还需要有效外圈、遮区确认点；每个孔至少三个点。';
    }
  } catch (error) {
    $('mask-status').textContent = error.message;
  }
};

$('mask-undo').onclick = () => {
  undoDraft(draft);
  refreshOverlay();
  if (previewMode === 'public' && isDraftComplete(draft)) render();
};

$('mask-clear').onclick = () => {
  clearDraft(draft);
  draft.colorHex = $('mask-color').value;
  previewMode = 'internal';
  uiTool = 'calibrate';
  refreshOverlay();
  render();
  $('mask-status').textContent = '编辑草稿已清除；已载入的交接记录不受影响。';
};

$('mode-internal').onclick = () => {
  if (recordSession) return;
  previewMode = 'internal';
  refreshOverlay();
  render();
};

$('mode-public').onclick = () => {
  if (recordSession) return;
  previewMode = 'public';
  refreshOverlay();
  render();
};

$('record-close').onclick = () => {
  recordSession = null;
  pendingRecordText = null;
  previewMode = 'internal';
  uiTool = 'calibrate';
  refreshOverlay();
  render();
  $('mask-status').textContent = '已退出交接记录；之后的内部预览或空草稿不会替换已下载记录中的边界。';
};

$('record-file').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    pendingRecordText = text;
    await activateRecord(text, {populate: true});
  } catch (error) {
    $('mask-status').textContent = error.message;
  } finally {
    event.target.value = '';
  }
};

$('reset').onclick = () => {
  mark = calibration();
  refreshOverlay();
  render();
};

$('upload').onchange = async event => {
  const id = ++load;
  try {
    const image = await importImage(event.target.files[0]);
    if (id === load) await replace(image, []);
  } catch (error) {
    if (id === load) $('status').textContent = error.message;
  } finally {
    event.target.value = '';
  }
};

$('demo').onclick = () => {
  ++load;
  void replace(demo(), demoAnchors);
};

$('settings').onsubmit = event => {
  event.preventDefault();
  render();
};
$('settings').oninput = () => {
  dirty();
  $('status').textContent = '视角已修改，请更新切图。';
};

$('output').onclick = event => {
  if ($('png').disabled || !plan) return;
  const [u, v] = fraction($('output'), event);
  const canvas = $('output');
  const x = Math.min(canvas.width - 1, Math.floor(u * canvas.width));
  const y = Math.min(canvas.height - 1, Math.floor(v * canvas.height));
  if (recordSession || previewMode === 'public') {
    if (!publicCoverage) return;
    const result = publicDescribe(plan, source, publicCoverage, x, y);
    $('probe').textContent = formatPublicProbe(result);
    return;
  }
  const d = describe(plan, source, x, y);
  $('probe').textContent =
    `源列 ${d.column} · 源行 ${d.row} · 经度 ${d.longitude.toFixed(2)}° · 纬度 ${d.latitude.toFixed(2)}°`;
};

$('png').onclick = () => {
  $('output').toBlob(blob => {
    if (blob) {
      deliver(blob, recordSession || previewMode === 'public' ? 'horizon-public.png' : 'horizon-view.png');
    }
  });
};

$('record').onclick = () => {
  void downloadRecord();
};

async function downloadRecord() {
  if (!plan) return;
  try {
    if (recordSession) {
      const text = await createPublicRecord(plan, source, recordSession.mask);
      deliver(new Blob([text], {type: 'application/json'}), 'horizon-public-record.json');
      $('mask-status').textContent = '公开取景记录已下载；遮挡边界、孔、确认点与颜色保持签出状态。';
      return;
    }
    if (isDraftComplete(draft)) {
      const text = await createPublicRecord(plan, source, draftMask(draft));
      deliver(new Blob([text], {type: 'application/json'}), 'horizon-public-record.json');
      $('mask-status').textContent = '公开取景记录已下载；遮挡边界、孔、确认点与颜色已冻结。';
      return;
    }
    deliver(new Blob([exportPlan(plan, source)], {type: 'application/json'}), 'horizon-view.json');
  } catch (error) {
    $('mask-status').textContent = error.message;
    $('status').textContent = error.message;
  }
}

$('public-record').onclick = async () => {
  if (!render()) return;
  await downloadRecord();
};

void replace(demo(), demoAnchors);
