import {handoff} from './landmarks.js';

// 冻结取景记录：画幅、校平标记、采样方案，以及固定在全景上的地标。
// 移出画面的地标不删除，带上原因留在记录里，编号与顺序保持原样。
export function exportPlan(plan,source,marks=[]){
  const points=marks.length?handoff(marks,source,plan):[];
  return JSON.stringify({
    version:2,projection:'rectilinear',
    source:{width:source.width,height:source.height},
    view:plan.cam.settings,
    anchors:plan.points,sourceUp:plan.frame.up,sampling:plan.sampling,
    marks:points,
  },null,2)+'\n';
}
