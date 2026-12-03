// 把漫游计划转成试映验收所需的帧计划：逐帧姿态、穹顶几何、
// 有名字画内标记的世界方向、时钟范围。标记与漫游解耦，馆方回来的帧只给标记名字。

import { sampleFrames } from './pose.js';
import { domeGeometry, plannedMarkerPosition } from './dome.js';
import { unit } from './math3d.js';

// markers: { 名字: [x,y,z] 世界方向 }
export function buildTrialFrames(roam, markers, options = {}) {
  if (!roam.feasible)
    throw Error('漫游尚不可行（存在近反向歧义或速率超限），无法建立试映帧计划。');
  const names = Object.keys(markers ?? {});
  if (names.length < 1 || names.length > 3) throw Error('试映标记须为 1–3 个有名字的画内标记。');
  const markerWorld = {};
  for (const name of names) markerWorld[name] = unit(markers[name]);

  const geo = domeGeometry(options.size ?? 1024, options.apertureDeg ?? 180);
  const frames = sampleFrames(roam).map((f) => ({
    index: f.index,
    t: f.t,
    pose: f.pose,
    orientDeltaDeg: f.orientDeltaDeg,
    rollRateDegPerSec: f.rollRateDegPerSec,
    markers: Object.fromEntries(
      names.map((name) => [name, plannedMarkerPosition(markerWorld[name], f.pose, geo)]),
    ),
  }));

  const pad = options.clockPadding ?? 1;
  return {
    version: 1,
    fps: roam.limits.fps,
    geo,
    markerWorld,
    frames,
    clockRange: [frames[0].t - pad, frames[frames.length - 1].t + pad],
  };
}
