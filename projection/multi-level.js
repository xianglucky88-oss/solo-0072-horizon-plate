// 多证据校平的兼容入口：核心实现位于 evidence.js / consensus.js / center.js。
// 保留一组语义化别名，方便按“多点/多证据校平”的不同叫法调用同一套判定。

export {
  DEFAULT_POLICY,
  normalizePolicy,
  solveConsensus,
  consensusLevel,
  solveLevelEvidence,
} from './consensus.js';

export {
  prepareEvidence,
  evaluateHorizon,
  evaluateVertical,
  angleBetweenRays,
} from './evidence.js';

export {
  planLevelingApply,
  planCenterRay,
  planCenterUV,
} from './center.js';

import {solveConsensus} from './consensus.js';

// 最直接的“给一批标记与策略，求校平判定”入口。
export function solveLevel(evidence, policy) {
  return solveConsensus(evidence, policy);
}

export const solveMultiLevel = solveConsensus;
