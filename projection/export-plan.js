export function exportPlan(plan,source){
  return JSON.stringify({version:1,projection:'rectilinear',source:{width:source.width,height:source.height},
    view:plan.cam.settings,anchors:plan.points,sourceUp:plan.frame.up,sampling:plan.sampling},null,2)+'\n';
}
