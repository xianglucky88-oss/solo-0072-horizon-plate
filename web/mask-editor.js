import {hexToRgb} from '../projection/mask-record.js';

export function createDraft() {
  return {
    tool: 'outer',
    colorHex: '#ff00ff',
    outer: [],
    holes: [],
    confirm: null,
    active: null
  };
}

export function addDraftPoint(draft, u, v, tool) {
  if (tool === 'confirm') {
    draft.confirm = [u, v];
    return;
  }
  if (tool !== 'outer' && tool !== 'hole') return;
  if (draft.active && draft.active.role !== tool) {
    throw Error('请先闭合或撤销当前轮廓，再开始另一条边。');
  }
  if (!draft.active) draft.active = {role: tool, points: []};
  draft.active.points.push([u, v]);
}

export function closeActiveLoop(draft) {
  if (!draft.active) throw Error('当前没有正在绘制的轮廓。');
  const {role, points} = draft.active;
  if (points.length < 3) throw Error('每条轮廓至少需要三个点。');
  const loop = points.map(p => [...p]);
  if (role === 'outer') draft.outer = loop;
  else draft.holes.push(loop);
  draft.active = null;
  return loop;
}

export function undoDraft(draft) {
  if (draft.active && draft.active.points.length) {
    draft.active.points.pop();
    if (!draft.active.points.length) draft.active = null;
    return;
  }
  if (draft.holes.length) {
    draft.holes.pop();
    return;
  }
  if (draft.outer.length) draft.outer = [];
  if (draft.confirm) draft.confirm = null;
}

export function clearDraft(draft) {
  draft.outer = [];
  draft.holes = [];
  draft.confirm = null;
  draft.active = null;
}

export function draftMask(draft) {
  return {
    color: hexToRgb(draft.colorHex),
    confirm: draft.confirm,
    outer: draft.outer,
    holes: draft.holes
  };
}

export function isDraftComplete(draft) {
  return Boolean(draft.outer.length >= 3 && draft.confirm &&
    draft.holes.every(loop => loop.length >= 3) && !draft.active);
}
