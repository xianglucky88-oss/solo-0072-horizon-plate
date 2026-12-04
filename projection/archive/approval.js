// 批准台账：已批准的预览/PNG 对应快照不可被点查试验改动；
// 只有正式证据变化后重新调用 approve() 才生成新的批准版本。
export function createApprovalLedger() {
  return {
    approved: null,
    history: [],
    approve(snapshot) {
      const record = {
        approvedAt: new Date().toISOString(),
        ...snapshot,
      };
      this.approved = record;
      this.history.push(record);
      return record;
    },
    clear() {
      this.approved = null;
    },
  };
}

// 对“档案 + 正式证据 + 取景 + 采样”做稳定指纹，判断工作稿是否需要重新批准。
export function resolutionFingerprint({archiveId, grid, confirmations, plan, mode}) {
  const evidence = (confirmations ?? [])
    .map(r => `${r.id}:${r.status}:${r.columns.join('-')}:${r.rows.join('-')}:${r.wrap ? 1 : 0}`)
    .sort()
    .join('|');
  const view = plan?.cam?.settings ? JSON.stringify(plan.cam.settings) : '';
  return [archiveId ?? 'archive', `${grid?.width}x${grid?.height}`, evidence, view, plan?.sampling ?? '', mode ?? 'gated'].join('//');
}

export function sameFingerprint(a, b) {
  return Boolean(a && b && a === b);
}
