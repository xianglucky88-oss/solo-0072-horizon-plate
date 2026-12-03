import {camera} from './camera.js';
import {levelUp} from './level.js';
import {worldFrame} from './world-frame.js';
import {anchorPair} from './anchors.js';
import {unit} from './vector.js';

export function createPlan(settings, anchors, sampling='bilinear'){
  if(!['nearest','bilinear'].includes(sampling))throw Error('采样方式无效。');
  const points=anchors===null?null:anchorPair(anchors);
  const cam=camera(settings),up=points?levelUp(points):[0,1,0];
  return {cam,frame:worldFrame(up),points,sampling};
}

// 应用多证据共识判定（或重开记录）时，直接使用已确定的朝上方向建立取景计划。
// points 仅用于下载记录里保留原始两点标记，不参与姿态计算。
export function createPlanWithUp(settings,up,{sampling='bilinear',points=null,evidenceState=null}={}){
  if(!['nearest','bilinear'].includes(sampling))throw Error('采样方式无效。');
  if(!Array.isArray(up)||up.length!==3||!up.every(Number.isFinite))
    throw Error('校平朝上方向无效。');
  const cam=camera(settings);
  const frame=worldFrame(unit(up));
  const plan={cam,frame,points,sampling};
  if(evidenceState!==null)plan.evidenceState=evidenceState;
  return plan;
}
