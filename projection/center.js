// 应用校平时的中心保持。
//
// 约定与 plan/camera 一致：相机光线先在“校平世界系”（x=东 east、y=上 up、z=前 forward）
// 中由 yaw/pitch 生成，再经 worldFrame(up) 的基矩阵映射回源图球面射线。
//
// 应用新的校平姿态时，默认把“当前照片中心指向的原图位置”C（旧 plan 的相机中心射线）
// 作为保持目标：只重算画面的水平朝向 yaw，使 C 在新校平系中的方位角与相机方位一致；
// pitch、fov、画幅保持用户当前设置（垂直方向因校平更新可能有小残差，即“尽量留在中心”）。
//
// 当目标位置在新姿态下接近竖直极点（方位退化）或其精确居中所需俯仰超出相机
// ±89° 表达范围、又或水平调整后它仍落在当前取景纵向角域之外时，返回 needsChoice，
// 由 UI 提示用户在源图上另行选好中心；用户显式选择的中心按 yaw+pitch 精确居中。

import {dot, unit} from './vector.js';
import {radians, degrees, clamp} from './angle.js';
import {worldFrame, toSource} from './world-frame.js';
import {toRay, toUV} from './sphere.js';
import {normalizeUV, angleBetweenRays} from './evidence.js';

export const PITCH_LIMIT_DEG = 89;   // 与 camera() 校验和表单 min/max 一致
export const YAW_LIMIT_DEG = 360;
const POLE_EPS_DEG = 1;             // 距天顶/地底 1° 内视为方位退化

export function wrapYawDeg(yaw) {
  let y = ((yaw + 180) % 360 + 360) % 360 - 180;
  if (y === -180) y = 180;
  return y;
}

// 已渲染 plan 的画面精确中心在源图中的方向（cam.forward 即相机中心轴）。
export function planCenterRay(plan) {
  return unit(toSource(plan.frame, plan.cam.forward));
}

export function planCenterUV(plan) {
  return toUV(planCenterRay(plan));
}

export function frameCoordinates(frame, ray) {
  const r = unit(ray);
  return [dot(r, frame.east), dot(r, frame.up), dot(r, frame.forward)];
}

// 计算在新 up 下让中心射线 C 对齐的水平朝向（yaw-only，pitch 沿用设置）。
export function centerAim({up, centerRay, pitchDeg = 0}) {
  const frame = worldFrame(unit(up));
  const c = unit(centerRay);
  const cf = frameCoordinates(frame, c);
  const horizontalNorm = Math.hypot(cf[0], cf[2]);
  const exactPitchDeg = degrees(Math.asin(clamp(cf[1], -1, 1)));
  const azimuthDeg = degrees(Math.atan2(cf[0], cf[2])); // 与 camera() 的 yaw 约定一致

  const pitchRad = radians(pitchDeg);
  const yawRad = radians(azimuthDeg);
  const cameraForward = [
    Math.sin(yawRad) * Math.cos(pitchRad),
    Math.sin(pitchRad),
    Math.cos(yawRad) * Math.cos(pitchRad),
  ];
  const aimedSource = unit(toSource(frame, cameraForward));
  const residualDeg = degrees(angleBetweenRays(aimedSource, c));

  return {
    frame,
    yawDeg: wrapYawDeg(azimuthDeg),
    pitchDeg,
    exactPitchDeg,
    residualDeg,
    azimuthWellDefined: horizontalNorm > Math.sin(radians(POLE_EPS_DEG)),
    centerFrame: cf,
  };
}

function verticalHalfFovDeg(settings) {
  const fov = Number.isFinite(settings.fov) ? settings.fov : 84;
  const w = Number.isFinite(settings.width) ? settings.width : 640;
  const h = Number.isFinite(settings.height) ? settings.height : 360;
  return degrees(Math.atan(Math.tan(radians(fov) / 2) * h / w));
}

// 应用校平前的中心规划。chosenCenterUV 存在时表示用户已按提示手动选好中心。
export function planLevelingApply(args) {
  const {newUp, settings = {}, oldPlan = null, chosenCenterUV = null} = args || {};
  if (!newUp || !Array.isArray(newUp) || newUp.length !== 3)
    throw new Error('缺少有效的校平朝上方向。');
  const pitchDeg = Number.isFinite(settings.pitch) ? settings.pitch : 0;

  let centerRay;
  let centerUV;
  let manual = false;

  if (chosenCenterUV) {
    const uv = normalizeUV(chosenCenterUV, '所选中心');
    centerUV = uv;
    centerRay = toRay(uv[0], uv[1]);
    manual = true;
  } else {
    if (!oldPlan || !oldPlan.frame || !oldPlan.cam)
      throw new Error('缺少当前取景计划，无法确定照片中心。');
    centerRay = planCenterRay(oldPlan);
    centerUV = toUV(centerRay);
  }

  const aim = centerAim({up: newUp, centerRay, pitchDeg});

  if (manual) {
    // 用户显式选中心：yaw+pitch 精确居中，但仍受相机角度表达范围约束。
    const pitch = aim.exactPitchDeg;
    const yaw = aim.yawDeg;
    if (Math.abs(pitch) > PITCH_LIMIT_DEG + 1e-9 || Math.abs(yaw) > YAW_LIMIT_DEG) {
      return {
        ok: false, needsChoice: true, reason: 'center-angle-range', manual, centerUV, aim,
        message: '所选中心在新校平姿态下过于接近天顶或地底，超出取景角度可表达的俯仰范围，请改选画面内的其他位置。',
      };
    }
    return {
      ok: true, needsChoice: false, manual: true, centerUV,
      yaw, pitch, residualDeg: 0, aim,
      summary: `所选原图位置已精确置于中心（方位 ${yaw.toFixed(2)}°，俯仰 ${pitch.toFixed(2)}°）。`,
    };
  }

  // 自动保持当前中心：只调水平朝向。
  if (!aim.azimuthWellDefined || Math.abs(aim.exactPitchDeg) > PITCH_LIMIT_DEG + 1e-9) {
    return {
      ok: false, needsChoice: true, reason: 'center-out-of-range', manual: false, centerUV, aim,
      message: '当前照片中心指向的原图位置在新校平姿态下接近竖直极点，超出原取景角度能表达的范围；请在全景上点选一个新的中心后再应用。',
    };
  }

  const vHalf = verticalHalfFovDeg(settings);
  if (aim.residualDeg > vHalf + 1e-9) {
    return {
      ok: false, needsChoice: true, reason: 'center-out-of-framing', manual: false, centerUV, aim,
      vHalfDeg: vHalf,
      message: `只调整水平朝向后，原中心位置仍偏离画面中心约 ${aim.residualDeg.toFixed(2)}°，超出当前取景纵向角域 ${vHalf.toFixed(2)}°；请先点选新的中心，或调整俯仰/视角后再应用。`,
    };
  }

  return {
    ok: true, needsChoice: false, manual: false, centerUV,
    yaw: aim.yawDeg, pitch: pitchDeg, residualDeg: aim.residualDeg, aim, vHalfDeg: vHalf,
    summary: `已保持当前中心对应的原图位置，仅调整水平朝向至 ${aim.yawDeg.toFixed(2)}°（垂直残差 ${aim.residualDeg.toFixed(2)}°）。`,
  };
}
