// 证据批次的浏览器状态：地平点 / 竖直参照、策略、最近一次可信校平与判定。
// 纯数据 + 订阅，不碰 DOM，便于 Node 检查与记录往返复用。

import {levelUp} from '../projection/level.js';
import {DEFAULT_POLICY} from '../projection/consensus.js';

const clone = value => JSON.parse(JSON.stringify(value));

export function createEvidenceStore() {
  const state = {
    horizons: [],    // {id,u,v}
    verticals: [],   // {id, top:{u,v}, bottom:{u,v}}
    policy: {...DEFAULT_POLICY},
    trustedUp: [0, 1, 0], // 前一次可信校平（初始为原朝向）
    trustedSource: 'original', // original | demo-two-point | two-point | consensus | record
    verdict: null,
    lastApply: null,
    sourceName: null,
    nextHorizonId: 1,
    nextVerticalId: 1,
  };
  const listeners = new Set();

  function emit() {
    for (const fn of listeners) fn();
  }

  function nextHorizonId() {
    return `H${state.nextHorizonId++}`;
  }
  function nextVerticalId() {
    return `V${state.nextVerticalId++}`;
  }

  function seedDemo(anchors, sourceName = '内置示例全景') {
    state.horizons = anchors.map(([u, v], i) => ({id: `H${i + 1}`, u, v}));
    state.verticals = [];
    state.policy = {...DEFAULT_POLICY};
    state.verdict = null;
    state.lastApply = null;
    state.sourceName = sourceName;
    state.nextHorizonId = anchors.length + 1;
    state.nextVerticalId = 1;
    try {
      state.trustedUp = levelUp(anchors);
      state.trustedSource = 'demo-two-point';
    } catch {
      state.trustedUp = [0, 1, 0];
      state.trustedSource = 'original';
    }
    emit();
  }

  function reset(sourceName = null) {
    state.horizons = [];
    state.verticals = [];
    state.policy = {...DEFAULT_POLICY};
    state.trustedUp = [0, 1, 0];
    state.trustedSource = 'original';
    state.verdict = null;
    state.lastApply = null;
    state.sourceName = sourceName;
    state.nextHorizonId = 1;
    state.nextVerticalId = 1;
    emit();
  }

  function addHorizon(point) {
    const [u, v] = point;
    const id = nextHorizonId();
    state.horizons.push({id, u, v});
    state.verdict = null;
    // 保留原有“点两处地平线即校平”的体验：空批次凑齐前两个地平点时，
    // 立即按两点约定建立可信校平（近重合等失败则保持原朝向）。
    if (state.horizons.length === 2 && state.trustedSource === 'original') {
      try {
        state.trustedUp = levelUp(state.horizons.slice(0, 2).map(h => [h.u, h.v]));
        state.trustedSource = 'two-point';
      } catch { /* 交给求解/提示流程 */ }
    }
    emit();
    return id;
  }

  function addVertical({top, bottom}) {
    const id = nextVerticalId();
    state.verticals.push({
      id,
      top: {u: top[0], v: top[1]},
      bottom: {u: bottom[0], v: bottom[1]},
    });
    state.verdict = null;
    emit();
    return id;
  }

  function remove(id) {
    const before = state.horizons.length + state.verticals.length;
    state.horizons = state.horizons.filter(h => h.id !== id);
    state.verticals = state.verticals.filter(v => v.id !== id);
    if (state.horizons.length + state.verticals.length !== before) {
      state.verdict = null;
      emit();
    }
  }

  function swapVertical(id) {
    const ref = state.verticals.find(v => v.id === id);
    if (!ref) return;
    const tmp = ref.top;
    ref.top = ref.bottom;
    ref.bottom = tmp;
    state.verdict = null;
    emit();
  }

  function setPolicy(policy) {
    state.policy = {...state.policy, ...policy};
  }

  function setVerdict(verdict) {
    state.verdict = verdict;
    emit();
  }

  function applyTrusted(up, source, lastApply = null) {
    state.trustedUp = [...up];
    state.trustedSource = source;
    if (lastApply) state.lastApply = lastApply;
    emit();
  }

  // 供求解器使用的输入（只含数据，顺序即当前录入顺序；求解内部按内容去重排序）。
  function evidenceInput() {
    return {
      horizons: state.horizons.map(h => ({id: h.id, u: h.u, v: h.v})),
      verticals: state.verticals.map(v => ({id: v.id, top: [v.top.u, v.top.v], bottom: [v.bottom.u, v.bottom.v]})),
    };
  }

  function serialize() {
    return clone({
      sourceName: state.sourceName,
      horizons: state.horizons,
      verticals: state.verticals,
      policy: state.policy,
      trustedUp: state.trustedUp,
      trustedSource: state.trustedSource,
      verdict: state.verdict,
      lastApply: state.lastApply,
    });
  }

  // 端点坐标兼容 {u,v} 与 [u,v] 两种记录写法。
  function readUV(value) {
    if (Array.isArray(value)) return {u: Number(value[0]), v: Number(value[1])};
    if (value && typeof value === 'object') return {u: Number(value.u ?? value.x), v: Number(value.v ?? value.y)};
    return {u: NaN, v: NaN};
  }

  // 从下载/打开的视角记录恢复；对缺字段保持宽容，对类型错误抛中文错误。
  function load(calibration) {
    if (!calibration || typeof calibration !== 'object') throw new Error('记录中没有证据批次。');
    const horizons = Array.isArray(calibration.horizons) ? calibration.horizons : [];
    const verticals = Array.isArray(calibration.verticals) ? calibration.verticals : [];
    state.horizons = horizons.map((h, i) => ({
      id: String(h.id ?? `H${i + 1}`),
      u: Number(h.u), v: Number(h.v),
    })).filter(h => Number.isFinite(h.u) && Number.isFinite(h.v));
    state.verticals = verticals.map((v, i) => {
      const top = readUV(v.top);
      const bottom = readUV(v.bottom);
      return {id: String(v.id ?? `V${i + 1}`), top, bottom};
    }).filter(v => Number.isFinite(v.top.u) && Number.isFinite(v.bottom.u) &&
      Number.isFinite(v.top.v) && Number.isFinite(v.bottom.v));
    state.policy = {...DEFAULT_POLICY, ...(calibration.policy ?? {})};
    if (Array.isArray(calibration.trustedUp) && calibration.trustedUp.length === 3 &&
        calibration.trustedUp.every(Number.isFinite)) {
      state.trustedUp = [...calibration.trustedUp];
    }
    state.trustedSource = calibration.trustedSource ?? 'record';
    state.verdict = calibration.verdict ?? null;
    state.lastApply = calibration.lastApply ?? null;
    state.sourceName = calibration.sourceName ?? null;
    state.nextHorizonId = state.horizons.reduce((m, h) => {
      const n = Number(String(h.id).replace(/^H/, ''));
      return Number.isFinite(n) ? Math.max(m, n + 1) : m;
    }, 1);
    state.nextVerticalId = state.verticals.reduce((m, v) => {
      const n = Number(String(v.id).replace(/^V/, ''));
      return Number.isFinite(n) ? Math.max(m, n + 1) : m;
    }, 1);
    emit();
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return {
    state, subscribe, seedDemo, reset, addHorizon, addVertical, remove, swapVertical,
    setPolicy, setVerdict, applyTrusted, evidenceInput, serialize, load,
  };
}
