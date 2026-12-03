import {camera} from './camera.js';
import {levelUp} from './level.js';
import {worldFrame} from './world-frame.js';
import {anchorPair} from './anchors.js';
export function createPlan(settings,anchors,sampling='bilinear',upOverride=null){
  if(!['nearest','bilinear'].includes(sampling))throw Error('采样方式无效。');
  const points=anchors===null?null:anchorPair(anchors);
  const cam=camera(settings),up=points?levelUp(points):(upOverride??[0,1,0]);
  return {cam,frame:worldFrame(up),points,sampling};
}
