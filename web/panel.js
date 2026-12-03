// 证据列表面板与判定结果展示（纯 DOM 渲染；操作按钮用 data-act/data-id，
// 由 app.js 统一委托处理，保证重渲染后事件仍然有效）。

const REASON_LABEL = {
  'no-evidence': '无有效证据',
  insufficient: '证据不足',
  'insufficient-constraints': '证据不足',
  'discard-cap': '超出舍弃上限',
  'tie-sets': '并列集合',
  degenerate: '标记接近重合',
  'sign-ambiguous': '上下方向未定',
  'spread-too-large': '可靠角差不足',
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function fmt(n, digits = 2) {
  return typeof n === 'number' && Number.isFinite(n) ? n.toFixed(digits) : '—';
}

function statusMap(verdict) {
  const map = new Map();
  if (!verdict) return map;
  for (const a of verdict.adopted ?? []) map.set(a.id, {kind: 'adopted', data: a});
  for (const r of verdict.rejected ?? []) map.set(r.id, {kind: 'rejected', data: r});
  return map;
}

function metricLine(id, status) {
  if (!status) return el('span', 'ev-state pending', '待校核');
  if (status.kind === 'adopted') {
    const m = status.data.metrics;
    if (status.data.kind === 'horizon' && m)
      return el('span', 'ev-state adopt', `支持 · 角距 ${fmt(m.angleDeg)}°`);
    if (status.data.kind === 'vertical' && m)
      return el('span', 'ev-state adopt',
        `支持 · 平面偏 ${fmt(m.planeAngleDeg)}° · 投影夹角 ${fmt(m.projAngleDeg)}° · 仰角 ${fmt(m.topElevDeg)}>${fmt(m.bottomElevDeg)}°`);
    return el('span', 'ev-state adopt', '支持');
  }
  const text = (status.data.failures ?? []).join('；') || '不支持';
  return el('span', 'ev-state reject', `舍弃 · ${text}`);
}

function rowButton(act, id, label, extraClass = '') {
  const btn = el('button', `mini-btn ${extraClass}`, label);
  btn.type = 'button';
  btn.dataset.act = act;
  btn.dataset.id = id;
  return btn;
}

export function renderEvidenceList(root, state, prepared) {
  root.replaceChildren();
  const verdict = state.verdict;
  const smap = statusMap(verdict);
  const invalidIds = new Set((prepared?.invalidVerticals ?? []).map(v => v.id));

  if (state.horizons.length === 0 && state.verticals.length === 0) {
    root.append(el('p', 'ev-empty', '还没有标记。在左侧全景上选择「加地平点」点击远处水平线；或选择「加竖直参照」，先点上端再点下端。'));
    return;
  }

  for (const h of state.horizons) {
    const row = el('div', 'ev-row');
    const head = el('div', 'ev-row-head');
    head.append(el('span', 'ev-badge horizon', '地平点'), el('strong', '', h.id));
    head.append(rowButton('delete', h.id, '删除', 'danger'));
    row.append(head);
    row.append(el('div', 'ev-coords', `u ${fmt(h.u, 4)} · v ${fmt(h.v, 4)}`));
    row.append(metricLine(h.id, smap.get(h.id)));
    root.append(row);
  }

  for (const v of state.verticals) {
    const invalid = invalidIds.has(v.id);
    const row = el('div', `ev-row${invalid ? ' invalid' : ''}`);
    const head = el('div', 'ev-row-head');
    head.append(el('span', 'ev-badge vertical', '竖直参照'), el('strong', '', v.id));
    head.append(rowButton('swap', v.id, '交换上下'));
    head.append(rowButton('delete', v.id, '删除', 'danger'));
    row.append(head);
    row.append(el('div', 'ev-coords',
      `▲上 (${fmt(v.top.u, 4)}, ${fmt(v.top.v, 4)})  ■下 (${fmt(v.bottom.u, 4)}, ${fmt(v.bottom.v, 4)})`));
    if (invalid) {
      row.append(el('span', 'ev-state reject', '无效：两端视线重合或彼此相反，不参与判定'));
    } else {
      row.append(metricLine(v.id, smap.get(v.id)));
    }
    root.append(row);
  }
}

function chip(text, cls = '') {
  return el('span', `chip ${cls}`, text);
}

export function renderVerdict(root, state) {
  root.replaceChildren();
  const v = state.verdict;
  if (!v) {
    const trustedLabel = {
      original: '当前为原朝向（尚未建立可信校平）',
      'demo-two-point': '已沿用示例两点校平作为前次可信姿态',
      'two-point': '已用两点校平建立可信姿态',
      consensus: '已应用上一次共识判定',
      record: '已从记录恢复可信姿态',
    }[state.trustedSource] ?? '当前保留的可信校平';
    root.append(el('div', 'verdict-idle', `判定区：${trustedLabel}。调整容差与舍弃上限后点击「求解并应用校平」。`));
    return;
  }

  const box = el('div', `verdict-box ${v.status === 'apply' ? 'apply' : 'hold'}`);
  const title = el('div', 'verdict-title',
    v.status === 'apply' ? '✓ 判定可应用：最佳支持集合唯一且朝上方向可靠' :
      `⏸ 保留前一次可信校平：${REASON_LABEL[v.reason] ?? v.reason ?? '需补充证据'}`);
  box.append(title);
  box.append(el('p', 'verdict-message', v.message));

  const metrics = el('div', 'verdict-metrics');
  metrics.append(chip(`支持 ${v.bestCount ?? v.adopted.length}/${v.total ?? (state.horizons.length + state.verticals.length)}`));
  if (typeof v.discardCount === 'number')
    metrics.append(chip(`舍弃 ${v.discardCount}（上限 ${v.policy?.maxDiscard ?? state.policy.maxDiscard}）`));
  if (typeof v.spreadDeg === 'number' && Number.isFinite(v.spreadDeg))
    metrics.append(chip(`朝上散布 ${fmt(v.spreadDeg)}° / 可靠角差 ${fmt(v.policy?.reliableAngleDeg ?? state.policy.reliableAngleDeg)}°`));
  if (typeof v.geometryMinAngleDeg === 'number')
    metrics.append(chip(`约束最小夹角 ${fmt(v.geometryMinAngleDeg)}°`));
  if (v.invalidCount) metrics.append(chip(`无效竖线 ${v.invalidCount}`, 'warn'));
  box.append(metrics);

  if (v.status === 'apply') {
    const adoptedWrap = el('div', 'verdict-list');
    adoptedWrap.append(el('div', 'verdict-list-title', '采纳的观察：'));
    const ids = (v.adopted ?? []).map(a => `${a.id}(${a.kind === 'horizon' ? '地平' : '竖直'})`);
    adoptedWrap.append(el('div', 'chips', ids.length ? ids.map(t => chip(t, 'ok')) : [el('span', '', '无')]));
    if ((v.rejected ?? []).length) {
      const rejWrap = el('div', 'verdict-list');
      rejWrap.append(el('div', 'verdict-list-title', '未采纳（计为舍弃）：'));
      rejWrap.append(el('div', 'chips', v.rejected.map(r => chip(`${r.id}`, 'bad'))));
      box.append(adoptedWrap, rejWrap);
    } else box.append(adoptedWrap);
  } else {
    if ((v.competingSets ?? []).length > 1) {
      const wrap = el('div', 'verdict-list');
      wrap.append(el('div', 'verdict-list-title', '并列的不同支持集合：'));
      for (const s of v.competingSets) {
        wrap.append(el('div', 'competing-set',
          `集合 {${s.ids.join(', ')}} · ${s.count} 条 · 散布 ${s.diamDeg == null ? '—' : fmt(s.diamDeg) + '°'}`));
      }
      box.append(wrap);
    }
    if ((v.needed ?? []).length) {
      const wrap = el('div', 'verdict-list');
      wrap.append(el('div', 'verdict-list-title', '待补证据：'));
      for (const n of v.needed) wrap.append(el('div', 'needed-item', `· ${n}`));
      box.append(wrap);
    }
    if ((v.rejected ?? []).length) {
      const wrap = el('div', 'verdict-list');
      wrap.append(el('div', 'verdict-list-title', '当前不支持的观察：'));
      for (const r of v.rejected) {
        wrap.append(el('div', 'reject-detail', `${r.id}：${(r.failures ?? []).join('；') || '不支持'}`));
      }
      box.append(wrap);
    }
  }

  root.append(box);
}
