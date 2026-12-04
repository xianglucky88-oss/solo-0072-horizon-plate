// 档案工作台状态：正式证据、工作稿、批准台账与点查试验状态。
// 纯状态与计算，不直接操作 DOM；由 web/app.js 绑定界面刷新。
import {
  createDemoArchive, createDemoEvidence, createArchiveSource,
  createContradictionConfirmation, ARCHIVE_ID,
} from '../projection/archive/demo-archive.js';
import {renderGatedPlate, resolutionSummary} from '../projection/archive/plate.js';
import {evaluatePoint} from '../projection/archive/decision.js';
import {
  resolveInterpretations, contradictionReport, createConfirmation,
} from '../projection/archive/model.js';
import {createApprovalLedger, resolutionFingerprint} from '../projection/archive/approval.js';
import {project} from '../projection/project.js';
import {lookup} from '../projection/lookup.js';

export class ArchiveStudio {
  constructor() {
    this.archive = createDemoArchive();
    this.evidence = createDemoEvidence();
    this.archiveSource = createArchiveSource();
    this.source = this.archiveSource;
    this.ledger = createApprovalLedger();
    this.draft = null;
    this.probe = null;
    this.classOverlay = true;
    this.edgeOverlay = true;
    this.changeListeners = new Set();
  }

  onChange(fn) {
    this.changeListeners.add(fn);
    return () => this.changeListeners.delete(fn);
  }
  emit() {
    for (const fn of this.changeListeners) fn();
  }

  // 全部停扫记录的扁平清单（点查临时排除下拉用）
  allRecords() {
    const out = [];
    for (const version of this.archive.versions) {
      for (const band of version.bands) {
        for (const record of band.records) {
          out.push({
            versionId: version.id, versionLabel: version.versionLabel ?? version.id,
            bandId: band.id, bandLabel: band.label ?? band.id,
            recordId: record.id, recordLabel: record.label ?? record.id,
          });
        }
      }
    }
    return out;
  }

  nextRegionId() {
    const used = new Set(this.evidence.map(r => r.id));
    for (let i = 1; i < 1000; i++) {
      const id = `R-${String(i).padStart(2, '0')}`;
      if (!used.has(id)) return id;
    }
    throw Error('编号区数量超出预期。');
  }

  addEvidence(input) {
    const region = createConfirmation({
      id: (input.id ?? '').trim() || this.nextRegionId(),
      status: input.status,
      columns: [Number(input.c0), Number(input.c1)],
      rows: [Number(input.r0), Number(input.r1)],
      wrap: input.wrap === true || Number(input.c0) > Number(input.c1),
      note: input.note ?? '',
    });
    if (this.evidence.some(r => r.id === region.id)) throw Error(`编号 ${region.id} 已存在。`);
    this.evidence.push(region);
    this.emit();
    return region;
  }

  removeEvidence(id) {
    this.evidence = this.evidence.filter(r => r.id !== id);
    if (this.probe) this.probe = null;
    this.emit();
  }

  addContradictionDemo() {
    if (!this.evidence.some(r => r.id === 'R-99')) this.evidence.push(createContradictionConfirmation());
    this.emit();
  }
  removeContradictionDemo() {
    this.evidence = this.evidence.filter(r => r.id !== 'R-99');
    this.emit();
  }
  hasContradictionDemo() {
    return this.evidence.some(r => r.id === 'R-99');
  }

  // 用当前取景计划计算工作稿；网格尺寸与档案一致时走档案门控，否则走经典采样。
  computeDraft(plan, source = this.source) {
    this.source = source;
    const fingerprint = resolutionFingerprint({
      archiveId: this.archive.id, grid: this.archive, confirmations: this.evidence, plan,
      mode: source.width === this.archive.width && source.height === this.archive.height ? 'gated' : 'classic',
    });
    if (source.width === this.archive.width && source.height === this.archive.height) {
      const gated = renderGatedPlate({
        plan, source, archive: this.archive, confirmations: this.evidence,
      });
      if (gated.contradiction) {
        const resolution = resolveInterpretations(this.archive, this.evidence);
        this.draft = {
          mode: 'contradiction', plan, fingerprint, plate: null,
          summary: resolutionSummary(resolution), contradiction: contradictionReport(resolution),
        };
      } else {
        this.draft = {
          mode: 'gated', plan, plate: gated, fingerprint,
          summary: resolutionSummary(gated.resolution), contradiction: null,
        };
      }
    } else {
      const plate = project(source, plan);
      plate.classes = new Uint8Array(plate.width * plate.height);
      plate.counts = {ok: plate.width * plate.height};
      this.draft = {mode: 'classic', plan, plate, fingerprint, summary: null, contradiction: null};
    }
    this.emit();
    return this.draft;
  }

  approve() {
    if (!this.draft) throw Error('还没有工作稿可批准。');
    if (this.draft.mode === 'contradiction') throw Error('存在矛盾证据且无相容解释，不能批准；请撤销冲突确认或补充证据。');
    const snapshot = {
      plate: this.draft.plate,
      plan: this.draft.plan,
      evidence: this.evidence.map(r => ({...r})),
      fingerprint: this.draft.fingerprint,
      mode: this.draft.mode,
      summary: this.draft.summary,
      archiveId: this.archive.id,
      source: this.source,
    };
    this.ledger.approve(snapshot);
    this.emit();
    return this.ledger.approved;
  }

  get approved() {
    return this.ledger.approved;
  }
  get dirty() {
    return !this.ledger.approved || this.ledger.approved.fingerprint !== this.draft?.fingerprint;
  }

  // ---- 点查 ----
  runProbeUV(u, v, meta = {}, sampling = 'bilinear', source = this.source) {
    const baseline = evaluatePoint({
      archive: this.archive, source, confirmations: this.evidence,
      u, v, sampling,
    });
    this.probe = {u, v, meta, sampling, source, baseline, trialExcludeId: null, trialExtras: [], trial: null};
    this.recomputeTrial();
    this.emit();
    return this.probe;
  }

  runProbeFromOutput(px, py, plan, source = this.source) {
    const [u, v] = lookup(plan, px, py);
    return this.runProbeUV(u, v, {fromOutput: {x: px, y: py}}, plan.sampling === 'nearest' ? 'nearest' : 'bilinear', source);
  }

  setTrialExclusion(recordId) {
    if (!this.probe) return;
    this.probe.trialExcludeId = recordId || null;
    this.recomputeTrial();
    this.emit();
  }

  addTrialConfirmation(input) {
    if (!this.probe) throw Error('请先选择一个点查落点。');
    const region = createConfirmation({
      id: (input.id ?? '').trim() || `R-TRIAL-${this.probe.meta.specId ?? 'X'}-${this.probe.trialExtras.length + 1}`,
      status: input.status,
      columns: [Number(input.c0), Number(input.c1)],
      rows: [Number(input.r0), Number(input.r1)],
      wrap: input.wrap === true || Number(input.c0) > Number(input.c1),
      note: '点查临时试验确认',
      trial: true,
    });
    if (this.probe.trialExtras.some(r => r.id === region.id)) throw Error(`试验编号 ${region.id} 已存在。`);
    this.probe.trialExtras.push(region);
    this.recomputeTrial();
    this.emit();
    return region;
  }

  removeTrialConfirmation(id) {
    if (!this.probe) return;
    this.probe.trialExtras = this.probe.trialExtras.filter(r => r.id !== id);
    this.recomputeTrial();
    this.emit();
  }

  recomputeTrial() {
    const p = this.probe;
    if (!p) return;
    p.trial = evaluatePoint({
      archive: this.archive, source: p.source ?? this.source, confirmations: this.evidence,
      u: p.u, v: p.v, sampling: p.sampling,
      excludeRecordId: p.trialExcludeId, extraConfirmations: p.trialExtras,
    });
  }

  exportDetail() {
    const approved = this.ledger.approved;
    return {
      kind: 'scan-archive-interpretation',
      archiveId: this.archive.id,
      grid: {width: this.archive.width, height: this.archive.height},
      confirmations: this.evidence,
      resolution: approved?.summary ?? this.draft?.summary ?? null,
      approval: approved ? {approvedAt: approved.approvedAt, fingerprint: approved.fingerprint, mode: approved.mode} : null,
      pointCheckPolicy: {
        consensus: '成片仅使用每个相容解释都认为已曝光的纹素',
        edgeRule: '任一相容解释中借色越过起止或停扫边即透明',
        classes: ['shot-transparent', 'confirmed-missing', 'disagreement', 'exposed-no-borrow'],
      },
    };
  }
}

export {ARCHIVE_ID};
