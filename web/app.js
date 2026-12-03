import {demo, demoAnchors} from '../projection/demo.js';
import {createPlanWithUp} from '../projection/plan.js';
import {project} from '../projection/project.js';
import {describe} from '../projection/describe.js';
import {exportPlan, parseViewRecord} from '../projection/record.js';
import {solveConsensus} from '../projection/consensus.js';
import {prepareEvidence} from '../projection/evidence.js';
import {levelUp} from '../projection/level.js';
import {planLevelingApply, planCenterUV} from '../projection/center.js';
import {importImage} from './import.js';
import {sourceView} from './source-view.js';
import {drawOverlay} from './overlay.js';
import {values} from './controls.js';
import {fraction} from './pointer.js';
import {draw} from './output.js';
import {deliver} from './download.js';
import {createEvidenceStore} from './evidence-store.js';
import {renderEvidenceList, renderVerdict} from './panel.js';

const $ = id => document.getElementById(id);

let source;
let plan;
let loadSeq = 0;
const store = createEvidenceStore();

// 交互状态：标记模式、竖直参照待定点、中心选择流程。
let mode = 'horizon';
let pendingEnd = null; // {role:'top'|'bottom', point:[u,v]}
let centerPick = false;
let pendingApply = null; // 判定可应用但中心需要用户选择时暂存

const POLICY_FIELDS = [
  ['pol-discard', 'maxDiscard'],
  ['pol-htol', 'horizonTolDeg'],
  ['pol-vtol', 'verticalTolDeg'],
  ['pol-reliab', 'reliableAngleDeg'],
];

function readPolicyForm() {
  const policy = {};
  for (const [id, key] of POLICY_FIELDS) {
    const input = $(id);
    const value = input.valueAsNumber;
    if (!Number.isFinite(value)) throw new Error('策略参数需要填写有效数值。');
    policy[key] = value;
  }
  store.setPolicy(policy);
  return store.state.policy;
}

function syncPolicyForm() {
  const p = store.state.policy;
  $('pol-discard').value = p.maxDiscard;
  $('pol-htol').value = p.horizonTolDeg;
  $('pol-vtol').value = p.verticalTolDeg;
  $('pol-reliab').value = p.reliableAngleDeg;
}

function dirty() {
  $('png').disabled = $('record').disabled = true;
  $('probe').textContent = '';
}

function statusLine() {
  const s = store.state;
  if (s.verdict?.status === 'apply')
    return `已应用校平：${s.verdict.adopted.length} 条观察支持，切图与反查使用同一姿态。`;
  if (s.horizons.length || s.verticals.length)
    return `保留前次可信校平（${trustedLabel(s.trustedSource)}）；共 ${s.horizons.length} 个地平点、${s.verticals.length} 条竖直参照，可继续补证或重新求解。`;
  return '没有标记，按原朝向取景；可先点两处地平点完成两点校平。';
}

function trustedLabel(source) {
  return ({
    original: '原朝向',
    'demo-two-point': '示例两点校平',
    'two-point': '两点校平',
    consensus: '共识判定',
    record: '记录恢复',
  })[source] ?? '已有校平';
}

// 用当前表单取景参数 + 已应用的可信朝上方向重建计划；渲染、反查、下载共用它。
function render() {
  dirty();
  try {
    const settings = values($('settings'));
    plan = createPlanWithUp(settings, store.state.trustedUp, {
      sampling: $('sampling').value,
      points: store.state.horizons.length === 2
        ? store.state.horizons.map(h => [h.u, h.v]) : null,
      evidenceState: store.serialize(),
    });
    draw($('output'), project(source, plan));
    $('png').disabled = $('record').disabled = false;
    $('status').textContent = statusLine();
  } catch (error) {
    $('status').textContent = error.message;
  }
}

function overlayModel() {
  const s = store.state;
  let prepared = null;
  try {
    prepared = prepareEvidence(store.evidenceInput(), s.policy);
  } catch {
    prepared = null;
  }
  const smap = new Map();
  if (s.verdict) {
    for (const a of s.verdict.adopted ?? []) smap.set(a.id, 'adopted');
    for (const r of s.verdict.rejected ?? []) smap.set(r.id, 'rejected');
  }
  const centerUV = plan ? planCenterUV(plan) : null;
  return {
    up: s.trustedUp,
    candidateUp: s.verdict?.status === 'hold' ? s.verdict.candidateUp : null,
    verdictStatus: s.verdict?.status ?? null,
    horizons: s.horizons.map(h => ({u: h.u, v: h.v, status: smap.get(h.id) ?? 'graded'})),
    verticals: s.verticals.map(v => ({
      id: v.id, top: v.top, bottom: v.bottom,
      status: smap.get(v.id) ?? 'graded',
      invalid: (prepared?.invalidVerticals ?? []).some(x => x.id === v.id),
    })),
    pending: pendingEnd,
    centerUV,
  };
}

function refreshEvidence() {
  let prepared = null;
  try {
    prepared = prepareEvidence(store.evidenceInput(), store.state.policy);
  } catch (error) {
    $('status').textContent = error.message;
  }
  drawOverlay($('overlay'), overlayModel());
  renderEvidenceList($('evidence-list'), store.state, prepared);
  renderVerdict($('verdict'), store.state);
  syncModeUI();
}

function syncModeUI() {
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
  $('role-pick-wrap').hidden = mode !== 'vertical';
  $('cancel-pending').hidden = mode !== 'vertical' || !pendingEnd;
  $('mark-hint').textContent = mode === 'vertical'
    ? '竖直参照：按所选角色点第一个端点（默认先点朝上的上端），再点另一端；完成后可在列表中交换上下。'
    : centerPick
      ? '请在全景上点击一个位置作为新的画面中心。'
      : '在源图上点击远处水平线添加地平点；凑齐两个地平点会自动完成原两点校平。';
}

function replace(image, seed) {
  source = image;
  sourceView($('source'), source);
  $('overlay').width = $('source').width;
  $('overlay').height = $('source').height;
  pendingEnd = null;
  centerPick = false;
  pendingApply = null;
  $('center-banner').hidden = true;
  if (Array.isArray(seed) && seed.length) store.seedDemo(seed);
  else store.reset(image?.name ?? null);
  syncPolicyForm();
  render();
  refreshEvidence();
}

function showCenterBanner(message) {
  $('center-banner-text').textContent = message;
  $('center-banner').hidden = false;
}

// 判定通过后的应用：中心保持 + 水平朝向调整；范围不足时转入选中心流程。
function applyVerdict(result, chosenCenterUV = null) {
  const settings = values($('settings'));
  let aim;
  try {
    aim = planLevelingApply({
      oldPlan: plan,
      newUp: result.up,
      settings,
      chosenCenterUV: chosenCenterUV ?? null,
    });
  } catch (error) {
    $('status').textContent = error.message;
    return;
  }

  if (!aim.ok) {
    centerPick = true;
    pendingApply = result;
    showCenterBanner(aim.message);
    syncModeUI();
    refreshEvidence();
    $('status').textContent = '应用前需要先选择中心：' + aim.message;
    return;
  }

  centerPick = false;
  pendingApply = null;
  $('center-banner').hidden = true;
  $('settings').elements.namedItem('yaw').value = String(Number(aim.yaw.toFixed(3)));
  $('settings').elements.namedItem('pitch').value = String(Number(aim.pitch.toFixed(3)));
  store.applyTrusted(result.up, 'consensus', {
    centerUV: aim.centerUV,
    yaw: aim.yaw,
    pitch: aim.pitch,
    residualDeg: aim.residualDeg,
    spreadDeg: result.spreadDeg,
    adopted: result.adopted.map(a => a.id),
    manual: aim.manual,
  });
  render();
  refreshEvidence();
  $('status').textContent = `已应用校平：采纳 ${result.adopted.length} 条观察，朝上散布 ${
    typeof result.spreadDeg === 'number' ? result.spreadDeg.toFixed(2) + '°' : '—'
  }；${aim.summary}`;
}

function runSolve() {
  try {
    readPolicyForm();
    const result = solveConsensus(store.evidenceInput(), store.state.policy);
    store.setVerdict(result);
    refreshEvidence();
    if (result.status === 'apply') {
      applyVerdict(result);
    } else {
      $('status').textContent = `未应用新判定，保留前次可信校平：${result.message}`;
    }
  } catch (error) {
    $('status').textContent = error.message;
  }
}

// ---- 事件绑定 ----
$('mode-bar').addEventListener('click', event => {
  const btn = event.target.closest('.mode-btn');
  if (!btn) return;
  mode = btn.dataset.mode;
  pendingEnd = null;
  if (centerPick) { centerPick = false; pendingApply = null; $('center-banner').hidden = true; }
  syncModeUI();
  drawOverlay($('overlay'), overlayModel());
});

$('cancel-pending').onclick = () => {
  pendingEnd = null;
  syncModeUI();
  drawOverlay($('overlay'), overlayModel());
};

$('center-cancel').onclick = () => {
  centerPick = false;
  pendingApply = null;
  $('center-banner').hidden = true;
  syncModeUI();
  drawOverlay($('overlay'), overlayModel());
  $('status').textContent = '已取消选择中心，仍保留前次可信校平。';
};

$('policy').onsubmit = event => { event.preventDefault(); runSolve(); };

$('quick-level').onclick = () => {
  const hs = store.state.horizons;
  if (hs.length < 2) { $('status').textContent = '两点快速校平至少需要两个地平点。'; return; }
  try {
    const up = levelUp(hs.slice(0, 2).map(h => [h.u, h.v]));
    store.setVerdict(null);
    store.applyTrusted(up, 'two-point', {yaw: values($('settings')).yaw});
    render();
    refreshEvidence();
    $('status').textContent = '已用前两个地平点完成原两点校平（正向球面基准）。';
  } catch (error) {
    $('status').textContent = error.message;
  }
};

// 证据列表操作委托（删除 / 交换上下）。
$('evidence-list').addEventListener('click', event => {
  const btn = event.target.closest('button[data-act]');
  if (!btn) return;
  const {act, id} = btn.dataset;
  if (act === 'delete') {
    store.remove(id);
    pendingEnd = null;
    render();
    refreshEvidence();
  } else if (act === 'swap') {
    store.swapVertical(id);
    render();
    refreshEvidence();
  }
});

$('overlay').onclick = event => {
  try {
    const uv = fraction($('overlay'), event);
    if (centerPick && pendingApply) {
      applyVerdict(pendingApply, uv);
      return;
    }
    if (mode === 'horizon') {
      store.addHorizon(uv);
    } else if (mode === 'vertical') {
      if (!pendingEnd) {
        pendingEnd = {role: $('v-role').value, point: uv};
      } else {
        const first = pendingEnd;
        const top = first.role === 'top' ? first.point : uv;
        const bottom = first.role === 'bottom' ? first.point : uv;
        store.addVertical({top, bottom});
        pendingEnd = null;
      }
    }
    refreshEvidence();
    render();
  } catch (error) {
    $('status').textContent = error.message;
  }
};

$('reset').onclick = () => {
  pendingEnd = null;
  centerPick = false;
  pendingApply = null;
  $('center-banner').hidden = true;
  store.reset();
  syncPolicyForm();
  render();
  refreshEvidence();
};

$('upload').onchange = async event => {
  const seq = ++loadSeq;
  try {
    const image = await importImage(event.target.files[0]);
    if (seq === loadSeq) replace(image, []);
  } catch (error) {
    if (seq === loadSeq) $('status').textContent = error.message;
  }
  event.target.value = '';
};

$('demo').onclick = () => { ++loadSeq; replace(demo(), demoAnchors); };

$('settings').onsubmit = event => { event.preventDefault(); render(); };
$('settings').oninput = () => { dirty(); $('status').textContent = '视角已修改，请更新切图。'; };

$('output').onclick = event => {
  if ($('png').disabled || !plan || !source) return;
  const [u, v] = fraction($('output'), event);
  const canvas = $('output');
  const d = describe(plan, source,
    Math.min(canvas.width - 1, Math.floor(u * canvas.width)),
    Math.min(canvas.height - 1, Math.floor(v * canvas.height)));
  $('probe').textContent = `源列 ${d.column} · 源行 ${d.row} · 经度 ${d.longitude.toFixed(2)}° · 纬度 ${d.latitude.toFixed(2)}°`;
};

$('png').onclick = () => $('output').toBlob(blob => {
  if (blob) deliver(blob, 'horizon-view.png');
});

$('record').onclick = () => {
  if (!plan || !source) return;
  deliver(new Blob([exportPlan(plan, source)], {type: 'application/json'}), 'horizon-view.json');
};

$('open-record').onclick = () => $('record-file').click();
$('record-file').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const rec = parseViewRecord(await file.text());
    const v = rec.view;
    const form = $('settings');
    form.elements.namedItem('yaw').value = v.yaw;
    form.elements.namedItem('pitch').value = v.pitch;
    form.elements.namedItem('fov').value = v.fov;
    form.elements.namedItem('width').value = v.width;
    form.elements.namedItem('height').value = v.height;
    $('sampling').value = rec.sampling === 'nearest' ? 'nearest' : 'bilinear';
    if (rec.calibration) {
      store.load(rec.calibration);
    } else {
      store.reset();
      store.applyTrusted(rec.sourceUp, 'record');
    }
    syncPolicyForm();
    render();
    refreshEvidence();
    const src = rec.source;
    const dimNote = src && source && (src.width !== source.width || src.height !== source.height)
      ? ` 记录源图为 ${src.width}×${src.height}，当前载入 ${source.width}×${source.height}；标记按归一化坐标恢复，可继续核查。`
      : '';
    $('status').textContent = `已重开视角记录：原证据与判定已恢复，可继续核查。${dimNote}`;
  } catch (error) {
    $('status').textContent = '记录打开失败：' + error.message;
  } finally {
    event.target.value = '';
  }
};

replace(demo(), demoAnchors);
