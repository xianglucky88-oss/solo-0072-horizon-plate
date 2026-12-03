// 竖版取景求解：
// 对每张工艺单，在允许的垂直视场内寻找零滚转（保持水平）rectilinear 相机，
// 让两个保护区按真实视线完整落入照片并满足各自的照片内最小边距；
// 排序：主点目标偏差（像素）→ 垂直视场与旧版差异（度）→ 光轴转动（度），
// 全部并列时按工艺单顺序。
import {normalizeJob} from './framing.js';
import {
  angleBetween, axisRotation, deg, hvFromRay, levelBasis, photoPlane,
  rayFromPhoto, unit,
} from './geometry.js';

// 由旧横版取景建立相机基与像面，用于把旧成片像素解释为真实视线。
function oldCamera(landscape) {
  const basis = levelBasis(landscape.view.yaw, landscape.view.pitch);
  const plane = photoPlane(landscape.width, landscape.height, landscape.verticalFov);
  return {basis, plane};
}

// 沿多边形边按弦长密集采样，保证斜向、跨经度缝的边也被逐点约束。
function samplePolygon(polygon, basis, plane) {
  const rays = [];
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    const a = polygon[i], b = polygon[(i + 1) % n];
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      rays.push(rayFromPhoto(basis, plane, x, y));
    }
  }
  return rays;
}

// 区域在旧横版中的视线最大张角：若超过新照片可用内框的对角张角，则任何取景都保不齐。
function regionSpan(regionRays) {
  let worst = 0;
  for (let i = 0; i < regionRays.length; i += 4) {
    for (let j = i + 1; j < regionRays.length; j += 4) {
      const d = angleBetween(regionRays[i], regionRays[j]);
      if (d > worst) worst = d;
    }
  }
  return worst;
}

// 评估一个相机基对某区域的可行性；返回最紧约束（负=违规，单位为像素）。
function regionViolation(basis, rays, plane, inset) {
  const pp = plane._tanPerPixel;
  const limH = plane.tanH - inset * pp;
  const limV = plane.tanV - inset * pp;
  let worst = Infinity;
  for (const ray of rays) {
    const hv = hvFromRay(basis, ray);
    if (!hv) return {feasible: false, gapPx: -Infinity, behind: true};
    const gap = Math.min(limH - Math.abs(hv[0]), limV - Math.abs(hv[1])) / pp;
    if (gap < worst) worst = gap;
  }
  return {feasible: worst >= -1e-9, gapPx: worst, behind: false};
}

// 主点在当前照片中的像素位置相对目标的偏差。
function mainPointGap(basis, plane, mainRay, target, sheet) {
  const hv = hvFromRay(basis, mainRay);
  if (!hv) return {feasible: false, dx: Infinity, dy: Infinity, distance: Infinity};
  const [px, py] = plane.hvToXY(hv[0], hv[1]);
  const dx = px - (target.x - sheet.photo.x);
  const dy = py - (target.y - sheet.photo.y);
  return {feasible: true, dx, dy, distance: Math.hypot(dx, dy)};
}

// 模式搜索：从给定起点收缩步长，在保持区域可行的前提下把主点偏差降到最小。
function patternSearch(start, evaluate, steps) {
  let cur = {yaw: start.yaw, pitch: start.pitch};
  let curScore = evaluate(cur);
  for (const stepDeg of steps) {
    let improved = true;
    let guard = 0;
    while (improved && guard++ < 600) {
      improved = false;
      for (const [dy, dp] of [[stepDeg, 0], [-stepDeg, 0], [0, stepDeg], [0, -stepDeg]]) {
        if (Math.abs(cur.pitch + dp) >= 89) continue;
        const cand = {yaw: cur.yaw + dy, pitch: cur.pitch + dp};
        const score = evaluate(cand);
        if (score.betterThan(curScore)) {
          cur = cand; curScore = score; improved = true;
        }
      }
    }
  }
  return {at: cur, score: curScore};
}

// 全局粗网格：覆盖整个朝向空间（含 ±180° 经缝环绕），挑出主点偏差最小的可行起点；
// 单起点贪心无法跨越不可行区域，必须先用网格定位可行盆地。
function coarseGrid(evaluate) {
  const feasibleStarts = [];
  let bestInfeasible = null;
  for (let yaw = -180; yaw < 180; yaw += 10) {
    for (let pitch = -80; pitch <= 80; pitch += 8) {
      const score = evaluate({yaw, pitch});
      if (score.feasible) feasibleStarts.push({pose: {yaw, pitch}, err: score.main.distance});
      else if (!bestInfeasible || score.minGap > bestInfeasible.score.minGap) {
        bestInfeasible = {pose: {yaw, pitch}, score};
      }
    }
  }
  feasibleStarts.sort((a, b) => a.err - b.err);
  return {feasibleStarts: feasibleStarts.slice(0, 4).map(s => s.pose), fallback: bestInfeasible?.pose ?? {yaw: 0, pitch: 0}};
}

// 固定 vfov 下求解；vfov 越界或无解返回 null。
function solveAtVfov(job, sheet, prepared, vfov) {
  if (vfov < sheet.verticalFov.min - 1e-9 || vfov > sheet.verticalFov.max + 1e-9) return null;
  const {mainRay, regionSamples, oldForward} = prepared;

  const evaluate = pose => {
    const basis = levelBasis(pose.yaw, pose.pitch);
    const plane = photoPlane(sheet.photo.width, sheet.photo.height, vfov);
    plane._tanPerPixel = 2 * plane.tanV / sheet.photo.height;
    let minGap = Infinity;
    const perRegion = [];
    for (const sample of regionSamples) {
      const r = regionViolation(basis, sample.rays, plane, sample.inset);
      if (!r.feasible) minGap = -Infinity;
      else minGap = Math.min(minGap, r.gapPx);
      perRegion.push({id: sample.id, gapPx: r.gapPx, behind: r.behind});
    }
    const gap = mainPointGap(basis, plane, mainRay, job.target, sheet);
    // 目标函数：先保证可行（minGap>=0），再最小化主点偏差；不可行时优先缩小最大违规。
    const feasible = minGap >= -1e-7 && gap.feasible;
    return {
      pose, basis, plane, perRegion, minGap,
      main: gap,
      feasible,
      objective: feasible ? gap.distance : 1e6 - Math.min(0, minGap),
      betterThan(other) {
        if (this.feasible !== other.feasible) return this.feasible;
        if (this.feasible) return this.main.distance < other.main.distance - 1e-10;
        return this.minGap > other.minGap + 1e-10;
      },
    };
  };

  // 1) 全局粗网格确定可行起点，再多起点模式搜索精修。
  const grid = coarseGrid(evaluate);
  const starts = grid.feasibleStarts.length ? grid.feasibleStarts : [grid.fallback];
  const steps = [8, 4, 2, 1, .5, .25, .1, .05, .02, .01, .004];
  let best = null;
  for (const start of starts) {
    const found = patternSearch(start, evaluate, steps);
    if (!found.score.feasible) continue;
    if (!best || found.score.main.distance < best.score.main.distance - 1e-10) best = found;
  }
  if (!best) return null;

  const score = best.score;
  const rotation = axisRotation(oldForward, score.basis.forward);
  const vfovDelta = Math.abs(vfov - job.landscape.verticalFov);
  return {
    sheetId: sheet.id,
    verticalFov: vfov,
    yaw: best.at.yaw,
    pitch: best.at.pitch,
    mainPointError: score.main.distance,
    mainPointDelta: {x: score.main.dx, y: score.main.dy},
    verticalFovDelta: vfovDelta,
    axisRotation: rotation,
    regions: score.perRegion,
    basis: score.basis,
    plane: score.plane,
  };
}

// 全局不可行判定：以区域平均视线为中心建立零滚转局部框，测量区域在像面 h、v
// 两个方向上实际占据的半张角；任一方向超过最大视场内框（再让 inset）即结构性装不下。
// 这是 rectilinear 像面下的真实容量，比单纯用射线最大夹角（对角）更严格、可直接归因。
function structuralLimit(job, sheet, prepared) {
  const maxVfov = sheet.verticalFov.max;
  const plane = photoPlane(sheet.photo.width, sheet.photo.height, maxVfov);
  const pp = 2 * plane.tanV / sheet.photo.height;
  return prepared.regionSamples.map(sample => {
    const insetTan = sample.inset * pp;
    const center = unit([0, 1, 2].map(i => sample.rays.reduce((s, r) => s + r[i], 0)));
    const lon = Math.atan2(center[0], center[2]);
    const basis = levelBasis(deg(lon), 0);
    let hMin = Infinity, hMax = -Infinity, vMin = Infinity, vMax = -Infinity, behind = false;
    for (const ray of sample.rays) {
      const hv = hvFromRay(basis, ray);
      if (!hv) { behind = true; continue; }
      hMin = Math.min(hMin, hv[0]); hMax = Math.max(hMax, hv[0]);
      vMin = Math.min(vMin, hv[1]); vMax = Math.max(vMax, hv[1]);
    }
    const needH = Math.max(Math.abs(hMin), Math.abs(hMax));
    const needV = Math.max(Math.abs(vMin), Math.abs(vMax));
    const capH = plane.tanH - insetTan;
    const capV = plane.tanV - insetTan;
    const span = regionSpan(sample.rays);
    const overrun = Math.max(needH - capH, needV - capV);
    return {
      id: sample.id,
      spanDeg: span,
      needHalfFov: {horizontal: deg(Math.atan(needH)), vertical: deg(Math.atan(needV))},
      capacityHalfFov: {horizontal: deg(Math.atan(capH)), vertical: deg(Math.atan(capV))},
      overrunTan: overrun,
      behind,
      impossible: behind || overrun > 1e-9,
    };
  });
}

// 全局可行性兜底验证：在最广允许视场下穷举整个朝向空间（含经缝环绕）。
// 最广视场的内框最大，只要这里没有任何姿态满足全部区域边距，收窄变焦只会更小，
// 因而可确证「即使放开变焦也不能保齐」。限制区域取“独立最优边距最差”的那个——
// 即单凭自身就最装不下的结构性瓶颈，而非联合姿态下被方位争夺放大的区。
function globalInfeasibility(job, sheet, prepared) {
  const vfov = sheet.verticalFov.max;
  const plane = photoPlane(sheet.photo.width, sheet.photo.height, vfov);
  plane._tanPerPixel = 2 * plane.tanV / sheet.photo.height;
  let worst = null;
  const standalone = prepared.regionSamples.map(sample => {
    let bestGap = -Infinity;
    let bestPose = null;
    for (let yaw = -180; yaw < 180; yaw += 4) {
      for (let pitch = -80; pitch <= 80; pitch += 4) {
        const basis = levelBasis(yaw, pitch);
        const r = regionViolation(basis, sample.rays, plane, sample.inset);
        if (r.gapPx > bestGap) { bestGap = r.gapPx; bestPose = {yaw, pitch}; }
      }
    }
    return {id: sample.id, standaloneGapPx: bestGap, bestPose};
  });
  for (let yaw = -180; yaw < 180; yaw += 4) {
    for (let pitch = -80; pitch <= 80; pitch += 4) {
      const basis = levelBasis(yaw, pitch);
      const perRegion = prepared.regionSamples.map(sample => {
        const r = regionViolation(basis, sample.rays, plane, sample.inset);
        return {id: sample.id, gapPx: r.gapPx, behind: r.behind};
      });
      const minGap = perRegion.reduce((m, r) => Math.min(m, r.gapPx), Infinity);
      if (!worst || minGap > worst.minGap) worst = {yaw, pitch, minGap, perRegion};
    }
  }
  const globallyInfeasible = worst.minGap < -1e-6;
  // 结构性瓶颈：独立最优边距最小（且为负）的区域；并列时再看联合最优姿态下的边距。
  const bottleneck = [...standalone].sort((a, b) => a.standaloneGapPx - b.standaloneGapPx)[0];
  const limiting = globallyInfeasible
    ? [{id: bottleneck.id, gapPx: bottleneck.standaloneGapPx, behind: false, structuralBottleneck: true}]
        .concat(worst.perRegion.filter(r => r.id !== bottleneck.id))
    : [];
  return {
    globallyInfeasible,
    widestVfov: vfov,
    bestEffort: {yaw: worst.yaw, pitch: worst.pitch, minGapPx: worst.minGap},
    standalone,
    limitingRegions: limiting,
  };
}

export function solvePortrait(rawJob, options = {}) {
  const job = normalizeJob(rawJob);
  const old = oldCamera(job.landscape);
  const mainRay = rayFromPhoto(old.basis, old.plane, job.landscape.visualPoint.x, job.landscape.visualPoint.y);
  const regionSamples = job.landscape.regions.map(region => ({
    id: region.id,
    inset: region.inset,
    rays: samplePolygon(region.polygon, old.basis, old.plane),
  }));
  const prepared = {
    mainRay, regionSamples,
    oldForward: old.basis.forward,
    oldPose: {yaw: job.landscape.view.yaw, pitch: job.landscape.view.pitch},
  };

  const vfovSteps = options.vfovSteps ?? 60;
  const report = job.sheets.map((sheet, order) => {
    const limits = structuralLimit(job, sheet, prepared);
    // 先在允许视场内逐档求解；若一档都不成立，再用最广视场做全局穷举兜底，
    // 以确证「放开变焦也不能保齐」并定位限制区域（而非仅因搜索失败就下结论）。
    const candidates = [];
    for (let i = 0; i <= vfovSteps; i++) {
      const vfov = sheet.verticalFov.min +
        (sheet.verticalFov.max - sheet.verticalFov.min) * i / vfovSteps;
      const sol = solveAtVfov(job, sheet, prepared, vfov);
      if (sol) candidates.push({...sol, order});
    }
    candidates.sort((a, b) =>
      a.mainPointError - b.mainPointError ||
      a.verticalFovDelta - b.verticalFovDelta ||
      a.axisRotation - b.axisRotation ||
      a.order - b.order);
    const best = candidates[0] ?? null;
    let hardImpossible = false;
    let global = null;
    let limiting;
    if (best) {
      limiting = [...best.regions].sort((a, b) => a.gapPx - b.gapPx).slice(0, 1);
    } else {
      global = globalInfeasibility(job, sheet, prepared);
      hardImpossible = global.globallyInfeasible;
      limiting = hardImpossible ? global.limitingRegions.slice(0, 1) : [];
    }
    return {
      sheetId: sheet.id,
      order,
      feasible: !!best,
      hardImpossible,
      best: best ? stripInternals(best) : null,
      limitingRegions: limiting,
      globalProof: global,
      spanCapacity: limits,
      candidatesTried: candidates.length,
    };
  });

  const feasible = report.filter(r => r.feasible).map(r => r.best);
  feasible.sort((a, b) =>
    a.mainPointError - b.mainPointError ||
    a.verticalFovDelta - b.verticalFovDelta ||
    a.axisRotation - b.axisRotation ||
    a.order - b.order);
  return {
    job,
    sheets: report,
    selected: feasible[0] ? feasible[0].sheetId : null,
    winner: feasible[0] ? stripInternals(feasible[0]) : null,
  };
}

function stripInternals(sol) {
  const {basis, plane, ...rest} = sol;
  return rest;
}

// 供渲染/点查复算：由选定解重建相机基与像面。
export function reconstruct(jobLike, sheetId, solution) {
  const job = jobLike.job ?? jobLike;
  const sheet = job.sheets.find(s => s.id === sheetId);
  if (!sheet) throw Error(`找不到工艺单 ${sheetId}。`);
  const basis = levelBasis(solution.yaw, solution.pitch);
  const plane = photoPlane(sheet.photo.width, sheet.photo.height, solution.verticalFov);
  plane._tanPerPixel = 2 * plane.tanV / sheet.photo.height;
  return {sheet, basis, plane};
}
