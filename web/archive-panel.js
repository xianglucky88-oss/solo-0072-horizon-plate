// 档案面板的 DOM 渲染：证据列表、档案树、批准栏与点查卡片。
// 只负责生成内容；事件由 web/app.js 在静态容器上委托绑定。
import {STATUS, STATUS_META, auditSummary} from '../projection/archive/decision.js';

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

const REASON_LABEL = {
  'exposed-region-violated': '与确认曝光区冲突（记录未覆盖该区）',
  'missing-region-violated': '与确认缺拍区冲突（记录仍覆盖该区）',
  'record-temporarily-excluded': '该记录被点查临时排除',
};

function statusBadge(status, extraClass = '') {
  const meta = STATUS_META[status] ?? {label: status, color: '#999'};
  return `<span class="badge ${extraClass}" style="--badge:${meta.color}">${esc(meta.label)}</span>`;
}

function rectText(rect) {
  const wrap = rect.wrap === true || rect.columns[0] > rect.columns[1];
  const cols = wrap
    ? `列 ${rect.columns[0]}→${rect.columns[1]}（跨零经）`
    : `列 ${rect.columns[0]}–${rect.columns[1]}`;
  return `${cols} · 行 ${rect.rows[0]}–${rect.rows[1]}`;
}

export function renderArchiveTree(el, studio) {
  el.innerHTML = studio.archive.versions.map(version => `
    <details class="version" open>
      <summary>${esc(version.versionLabel ?? version.id)} <span class="muted">${version.bands.length} 带</span></summary>
      ${version.bands.map(band => `
        <div class="band">
          <div class="band-head">${esc(band.label ?? band.id)} <span class="muted">行 ${band.rows[0]}–${band.rows[1]}</span></div>
          <ul class="record-list">
            ${band.records.map(record => `
              <li>
                <div class="record-head"><code>${esc(record.id)}</code> ${esc(record.label ?? '')}</div>
                <div class="muted small">覆盖：${record.coverage.map(rectText).join('；')}</div>
                ${(record.barriers ?? []).length ? `<div class="edge-chips">${record.barriers.map(e =>
                  `<span class="edge-chip" title="${esc(e.label ?? '')}">⛔ ${e.axis === 'h' ? '横边' : '纵边'} ${e.at} · ${esc(e.kind === 'stop' ? '停扫边' : e.kind === 'start' ? '起止边' : '边')}</span>`).join('')}</div>` : '<div class="muted small">无借色边限制</div>'}
              </li>`).join('')}
          </ul>
        </div>`).join('')}
    </details>`).join('');
}

export function renderEvidenceList(el, studio) {
  if (!studio.evidence.length) {
    el.innerHTML = '<li class="muted">尚无正式编号确认区。</li>';
    return;
  }
  el.innerHTML = studio.evidence.map(r => `
    <li class="evidence-item ${r.status}">
      <div class="evidence-main">
        <code>${esc(r.id)}</code>
        <span class="evidence-status ${r.status}">${r.status === 'exposed' ? '确认曝光' : '确认缺拍'}</span>
        <span class="muted small">${rectText(r)}</span>
        ${r.note ? `<div class="muted small">${esc(r.note)}</div>` : ''}
      </div>
      <button type="button" class="mini" data-action="remove-evidence" data-id="${esc(r.id)}">移除</button>
    </li>`).join('');
}

function clashLines(report) {
  if (!report) return '';
  const lines = [];
  for (const clash of report.directClashes ?? []) {
    lines.push(`<li>证据直接重叠：<code>${esc(clash.regionA)}</code>（${clash.statusA === 'exposed' ? '曝光' : '缺拍'}）与 <code>${esc(clash.regionB)}</code>（${clash.statusB === '曝光' ? '曝光' : '缺拍'}）在 ${clash.count} 个纹素上互相矛盾，例如 ${clash.sampleTexels.slice(0, 4).map(t => `(${t[0]},${t[1]})`).join(' ')}。</li>`);
  }
  for (const region of report.regions ?? []) {
    const records = new Set();
    for (const v of region.violations) for (const rec of v.records ?? []) if (rec.recordId) records.add(`${rec.versionId}/${rec.recordId}`);
    lines.push(`<li>编号区 <code>${esc(region.regionId)}</code>（${region.status === 'exposed' ? '确认曝光' : '确认缺拍'}）无法被任何整轮解释满足；阻挡记录：${records.size ? [...records].map(esc).join('、') : '全部候选记录'}。</li>`);
  }
  return `<ul class="clash-list">${lines.join('')}</ul>`;
}

export function renderBanner(el, studio) {
  const draft = studio.draft;
  if (draft?.mode === 'contradiction') {
    el.className = 'archive-banner contradiction';
    el.innerHTML = `<strong>没有相容的整轮解释：</strong>所有档案版本与停扫记录都无法同时解释当前确认区。
      ${clashLines(draft.contradiction)}
      <p>已保留并继续使用<strong>上次批准的成片（局部源图）</strong>；全幅旧图仍可跨接缝环绕取样。请点查矛盾点或撤销冲突确认后再重新批准。</p>
      <button type="button" class="mini" data-action="undo-contradiction">撤销矛盾确认 R-99</button>`;
    return;
  }
  el.className = 'archive-banner ok';
  const summary = draft?.summary;
  const rejected = (summary?.rejectedVersions ?? []).map(v =>
    `<li><code>${esc(v.versionId)}</code> 整版 ${v.count} 个解释被排除：${v.reasons.map(c => REASON_LABEL[c] ?? c).join('；')}</li>`).join('');
  el.innerHTML = `当前正式证据下，<strong>${summary?.compatible ?? '—'}</strong> / ${summary?.allInterpretations ?? '—'} 个整轮解释相容；成片只采用每个相容解释都认为已曝光的纹素。
    ${rejected ? `<ul class="reject-list">${rejected}</ul>` : ''}`;
}

export function renderApprovalBar(el, studio) {
  const approved = studio.approved;
  const dirty = studio.dirty;
  if (studio.draft?.mode === 'contradiction') {
    el.innerHTML = `<div class="approval-state bad">⚠ 工作稿存在矛盾证据，不能批准；上方成片与 PNG 保持上次批准版本。</div>
      <button type="button" id="approve-btn" disabled>批准成片</button>`;
    return;
  }
  if (!approved) {
    el.innerHTML = `<div class="approval-state">尚无批准版本。</div><button type="button" id="approve-btn" data-action="approve">批准当前成片</button>`;
    return;
  }
  const time = new Date(approved.approvedAt).toLocaleString('zh-CN', {hour12: false});
  el.innerHTML = `
    <div class="approval-state ${dirty ? 'pending' : 'good'}">
      ${dirty ? '● 工作稿有未批准变更（取景或正式证据已改）' : '✓ 工作稿与已批准成片一致'}<br>
      <span class="muted small">上次批准：${esc(time)} · 指纹 <code>${esc(approved.fingerprint.slice(0, 12))}</code> · ${approved.mode === 'classic' ? '经典采样' : '档案共同确认'}</span>
    </div>
    <button type="button" id="approve-btn" data-action="approve" ${dirty ? '' : 'disabled'}>${dirty ? '正式批准新成片' : '已是最新批准'}</button>
    <p class="muted small">点查中的临时排除/试新增只影响点查卡片，不会改动这里的已批准预览与 PNG；只有正式确认后重新批准才会更新下载文件。</p>`;
}

function cornerRows(audit) {
  return audit.cornerAudits.map(c => {
    const cs = c.consensus;
    const recs = [...new Set(cs.blockingRecords.map(r => r.recordId))].filter(Boolean);
    const exposing = [...new Set(cs.exposingRecords.map(r => r.recordId))].filter(Boolean);
    return `<li class="corner-row">
      <div><code>纹素 (列${c.col}, 行${c.row})</code> 权重 ${c.weight.toFixed(3)} · 源 RGBA (${c.sourceRGBA.join(',')})${c.alpha === 0 ? ' · <strong class="shot-alpha">alpha=0 实拍透明</strong>' : ''}</div>
      <div class="muted small">共同曝光 ${cs.exposedCount}/${cs.total}；曝光记录：${exposing.length ? exposing.map(esc).join('、') : '无'}${recs.length ? `；阻挡记录：${recs.map(esc).join('、')}` : ''}</div>
      ${c.missingRegionId ? `<div class="small confirm-ref">被编号缺拍区 <code>${esc(c.missingRegionId)}</code> 覆盖${c.missingRegionTrial ? '（试验）' : ''}</div>` : ''}
    </li>`;
  }).join('');
}

function edgeRows(audit) {
  if (!audit.edgeAudits.length) return '<li class="muted small">本次平滑取色没有跨过激活的网格边（或为最近点采样）。</li>';
  return audit.edgeAudits.map(e => `
    <li class="edge-row">
      <code>${esc(e.edge.key)}</code>（${e.edge.axis === 'v' ? '纵向经度边' : '横向纬度边'}，规范坐标 ${e.edge.at}，两侧列/行 ${e.edge.between.join(' / ')}）
      <ul>${e.hits.map(h => `<li>相容记录 <code>${esc(h.recordId)}</code>（${esc(h.versionId)}/${esc(h.bandId)}）声明 ${esc(h.kind === 'stop' ? '停扫边' : '起止边')}：${esc(h.label)}</li>`).join('')}</ul>
    </li>`).join('');
}

function blockerList(audit) {
  if (!audit.blockers.length) return '<li class="ok-text">全部参与纹素均被所有相容解释共同确认，且没有相容记录禁止越过所跨边。</li>';
  return audit.blockers.map(b => `<li>${esc(b.message)}</li>`).join('');
}

function colorableBlock(audit) {
  if (audit.status === STATUS.OK) return '';
  if (!audit.colorableCount) {
    return `<div class="colorable none"><strong>找不到一个能照常取色的整轮解释。</strong>${audit.status === STATUS.CONTRADICTION ? '当前相容解释集合为空。' : '所有相容解释都会阻挡该落点。'}</div>`;
  }
  const first = audit.colorable[0];
  return `<div class="colorable yes">可照常取色的整轮解释 <strong>${audit.colorableCount}</strong> 个；例如 <code>${esc(first.interpretationId)}</code>（${esc(first.versionLabel)}，记录选择 ${Object.entries(first.picks).map(([b, r]) => `${b}=${r}`).join('，')}）。</div>`;
}

function trialCard(studio) {
  const p = studio.probe;
  if (!p) return '';
  const options = ['<option value="">不排除任何记录</option>']
    .concat(studio.allRecords().map(r =>
      `<option value="${esc(r.recordId)}" ${p.trialExcludeId === r.recordId ? 'selected' : ''}>${esc(r.versionId)} / ${esc(r.bandId)} / ${esc(r.recordId)}（${esc(r.recordLabel)}）</option>`))
    .join('');
  const trial = p.trial;
  const delta = trial && p.baseline.status !== trial.status
    ? `<div class="trial-delta">结论变化：${statusBadge(p.baseline.status)} → ${statusBadge(trial.status)}</div>`
    : `<div class="trial-delta same">试验结论与正式判定相同（${STATUS_META[trial?.status]?.label ?? '—'}）。</div>`;
  const trialColorable = trial ? (trial.status === STATUS.OK
    ? `<div class="colorable yes">试验落点可照常取色${trial.color ? `，采样 RGBA (${trial.color.join(',')})` : ''}。</div>`
    : trial.colorableCount
      ? `<div class="colorable yes">试验下仍有 <strong>${trial.colorableCount}</strong> 个能照常取色的整轮解释，例如 <code>${esc(trial.colorable[0].interpretationId)}</code>。</div>`
      : '<div class="colorable none"><strong>试验判定下不存在能照常取色的整轮解释。</strong></div>')
    : '';
  const chips = p.trialExtras.map(r =>
    `<span class="trial-chip"><code>${esc(r.id)}</code> ${r.status === 'exposed' ? '曝光' : '缺拍'} ${rectText(r)} <button type="button" class="mini" data-action="remove-trial" data-id="${esc(r.id)}">×</button></span>`).join('');
  return `
  <div class="trial-box">
    <h4>点查试验（仅作用于本落点，不动已批准预览/PNG）</h4>
    <label class="trial-select">临时排除一份停扫记录
      <select data-trial-exclude>${options}</select>
    </label>
    ${trial ? `<div class="trial-result">试验判定 ${statusBadge(trial.status)} <span class="muted small">相容解释 ${trial.compatibleCount}/${trial.allInterpretationCount}</span>${delta}</div>${trialColorable}` : ''}
    <form data-trial-form class="region-form compact">
      <label>试验编号 <input name="tid" type="text" placeholder="自动" maxlength="24"></label>
      <label>结论 <select name="tstatus"><option value="exposed">试确认曝光</option><option value="missing">试确认缺拍</option></select></label>
      <label>列 <span><input name="tc0" type="number" value="719" min="0" required> – <input name="tc1" type="number" value="0" min="0" required></span></label>
      <label>行 <span><input name="tr0" type="number" value="90" min="0" required> – <input name="tr1" type="number" value="90" min="0" required></span></label>
      <label class="inline"><input name="twrap" type="checkbox" checked> 跨零经线</label>
      <button type="submit">试新增确认</button>
    </form>
    ${chips ? `<div class="trial-chips">${chips}</div>` : ''}
  </div>`;
}

export function renderPointCheck(el, studio) {
  const p = studio.probe;
  if (!p) {
    el.innerHTML = '<p class="hint">点击上方核对点，或点击已批准成片中的任意像素。点查中的临时排除与试新增不会改动已批准预览和 PNG。</p>';
    return;
  }
  const a = p.baseline;
  el.innerHTML = `
    <div class="pc-head">
      ${statusBadge(a.status, 'pc-badge')}
      <h3>${esc(p.meta.title ?? '成像素落点')}</h3>
    </div>
    <p class="pc-coords">u=${a.u.toFixed(5)} · v=${a.v.toFixed(5)} · 采样 ${a.sampling === 'nearest' ? '最近点' : '线性'}<br>
      档案网格经度（零经线=接缝左缘）${a.longitudeGrid.toFixed(2)}° · 纬度 ${a.latitude.toFixed(2)}°
      ${p.meta.fromOutput ? ` · 成片像素 (${p.meta.fromOutput.x},${p.meta.fromOutput.y})` : ''}</p>
    <div class="pc-section">
      <h4>正式判定：${esc(STATUS_META[a.status].label)}</h4>
      <ul class="blocker-list">${blockerList(a)}</ul>
      <h4>实际参与判定的纹素</h4>
      <ul class="corner-list">${cornerRows(a)}</ul>
      <h4>实际越过的边与造成阻挡的相容记录</h4>
      <ul class="edge-list">${edgeRows(a)}</ul>
      ${colorableBlock(a)}
      <details class="audit-text"><summary>文字判定摘要</summary><pre>${esc(auditSummary(a))}</pre></details>
    </div>
    ${trialCard(studio)}`;
}

export function renderArchivePanels(studio) {
  renderBanner(document.getElementById('archive-banner'), studio);
  renderArchiveTree(document.getElementById('archive-tree'), studio);
  renderEvidenceList(document.getElementById('evidence-list'), studio);
  renderApprovalBar(document.getElementById('approval-bar'), studio);
  renderPointCheck(document.getElementById('pointcheck'), studio);
  const undo = document.getElementById('contradiction-undo');
  const demo = document.getElementById('contradiction-demo');
  if (undo && demo) {
    undo.hidden = !studio.hasContradictionDemo();
    demo.disabled = studio.hasContradictionDemo();
  }
}
