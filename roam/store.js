// 漫游版本留存与计划/实采差异复看。
// 停止试映不删除上一版已通过的漫游；计划与原始采样均原样落盘，验收结论另存，
// 任何流程都不会回写或“修正”采样帧姿态。

import { mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

function round(n, p = 9) {
  return Number.isFinite(n) ? Number(n.toFixed(p)) : n;
}

function roundVec(v) {
  return v?.map((n) => round(n));
}

export function serializeRoam(roam) {
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    limits: roam.limits,
    duration: round(roam.duration),
    start: round(roam.start),
    feasible: roam.feasible,
    anchors: roam.anchors.map((a) => ({
      t: round(a.t),
      forward: roundVec(a.forward),
      ...(a.up ? { up: roundVec(a.up) } : {}),
    })),
    segments: roam.segments.map((s) => ({
      index: s.index,
      span: s.span.map((n) => round(n)),
      dt: round(s.dt),
      kind: s.kind,
      note: s.note,
      angleDeg: round(s.angleDeg, 6),
      totalRollDeg: round(s.totalRollDeg, 6),
      maxOrientDegPerSec: round(s.maxOrientDegPerSec, 6),
      maxRollDegPerSec: round(s.maxRollDegPerSec, 6),
      feasible: s.feasible,
      violations: s.violations,
    })),
    ambiguity: roam.ambiguity,
    infeasible: roam.infeasible,
  };
}

export function serializeTrialFrames(tf) {
  return {
    version: 1,
    fps: tf.fps,
    geo: tf.geo,
    clockRange: tf.clockRange.map((n) => round(n)),
    markerWorld: Object.fromEntries(Object.entries(tf.markerWorld).map(([k, v]) => [k, roundVec(v)])),
    frames: tf.frames.map((f) => ({
      index: f.index,
      t: round(f.t),
      pose: roundVec(f.pose),
      orientDeltaDeg: round(f.orientDeltaDeg, 6),
      rollRateDegPerSec: round(f.rollRateDegPerSec, 6),
      markers: f.markers,
    })),
  };
}

// 试映结果：原始采样深拷贝落盘，保证后续任何操作都改不到验收依据。
function freezeSamples(samples) {
  return samples.map((s) => ({
    clock: s.clock,
    width: s.width,
    height: s.height,
    ...(Number.isInteger(s.plannedIndex) ? { plannedIndex: s.plannedIndex } : {}),
    markers: s.markers.map((m) => ({ name: m.name, x: m.x, y: m.y })),
  }));
}

export class RoamStore {
  constructor(root) {
    this.root = root;
  }

  async #ensure() {
    await mkdir(join(this.root, 'roams'), { recursive: true });
  }

  // 保存一版漫游及其试映帧计划；返回版本 id。
  async saveRoam(name, roam, trialFrames) {
    await this.#ensure();
    const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${name}`;
    const dir = join(this.root, 'roams', id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'roam.json'), JSON.stringify(serializeRoam(roam), null, 2) + '\n');
    if (trialFrames)
      await writeFile(join(dir, 'trial-frames.json'), JSON.stringify(serializeTrialFrames(trialFrames), null, 2) + '\n');
    await writeFile(join(dir, 'meta.json'), JSON.stringify({ id, name, state: 'planned', createdAt: new Date().toISOString() }, null, 2) + '\n');
    return id;
  }

  // 追加一次试映记录与验收结论；仅当 accepted 才把版本标记为通过。
  async recordTrial(roamId, label, samples, verdict) {
    const dir = join(this.root, 'roams', roamId);
    const trialsDir = join(dir, 'trials');
    await mkdir(trialsDir, { recursive: true });
    const trialId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${label}`;
    await writeFile(join(trialsDir, `${trialId}.samples.json`), JSON.stringify(freezeSamples(samples), null, 2) + '\n');
    await writeFile(join(trialsDir, `${trialId}.verdict.json`), JSON.stringify({
      trialId, label, recordedAt: new Date().toISOString(), ...verdict,
    }, null, 2) + '\n');
    if (verdict.verdict === 'accepted') {
      const metaPath = join(dir, 'meta.json');
      const meta = JSON.parse(await readFile(metaPath, 'utf8'));
      meta.state = 'accepted';
      meta.lastAcceptedTrial = trialId;
      await writeFile(metaPath, JSON.stringify(meta, null, 2) + '\n');
    }
    return trialId;
  }

  async list() {
    await this.#ensure();
    const ids = await readdir(join(this.root, 'roams'));
    return Promise.all(ids.map(async (id) => {
      const meta = JSON.parse(await readFile(join(this.root, 'roams', id, 'meta.json'), 'utf8'));
      return meta;
    }));
  }

  async load(roamId) {
    const dir = join(this.root, 'roams', roamId);
    return {
      meta: JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8')),
      roam: JSON.parse(await readFile(join(dir, 'roam.json'), 'utf8')),
      trialFrames: JSON.parse(await readFile(join(dir, 'trial-frames.json'), 'utf8')),
    };
  }

  // 停止试映：保留全部已存版本；可选只清理未通过的临时版本，默认不动任何数据。
  async stopTrial(deleteUnaccepted = false) {
    if (!deleteUnaccepted) return { kept: await this.list() };
    const metas = await this.list();
    const removed = [];
    for (const meta of metas) {
      if (meta.state !== 'accepted') {
        await rm(join(this.root, 'roams', meta.id), { recursive: true, force: true });
        removed.push(meta.id);
      }
    }
    return { kept: await this.list(), removed };
  }

  // 复看：逐帧列出计划标记位置与实采观察位置、误差与时钟残差。
  static diffPlanVsSamples(verdict) {
    const rows = verdict.bestFit?.rows ?? [];
    return rows.map((row) => ({
      sampleIndex: row.sampleIndex,
      clock: round(row.clock, 6),
      plannedIndex: row.plannedIndex,
      plannedTime: round(row.plannedTime, 6),
      markers: row.matches.map((m) => (m.visible
        ? {
          name: m.name,
          observed: { x: round(m.observed.x, 6), y: round(m.observed.y, 6) },
          planned: { x: round(m.planned.x, 6), y: round(m.planned.y, 6) },
          error: round(m.error, 6),
          withinTolerance: m.withinTolerance,
        }
        : { name: m.name, visible: false })),
    }));
  }
}
