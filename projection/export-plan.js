export function exportPlan(plan,source,detail=null){
  const record={version:1,projection:'rectilinear',source:{width:source.width,height:source.height},
    view:plan.cam.settings,anchors:plan.points,sourceUp:plan.frame.up,sampling:plan.sampling};
  if(detail && typeof detail==='object') record.archive=detail;
  return JSON.stringify(record,null,2)+'\n';
}
