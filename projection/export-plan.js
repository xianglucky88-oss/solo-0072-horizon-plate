import {FACES} from './cube-faces.js';
import {digest} from './digest.js';
export function exportPlan(plan,source){
  if(source.kind==='cube')
    return JSON.stringify({version:1,projection:'rectilinear',
      source:{kind:'cube',size:source.size,faces:Object.fromEntries(FACES.map(face=>[face,
        {rotation:source.rotations[face]*90,digest:digest(source.faces[face].data)}]))},
      view:plan.cam.settings,anchors:null,sourceUp:plan.frame.up,sampling:plan.sampling},null,2)+'\n';
  return JSON.stringify({version:1,projection:'rectilinear',source:{kind:'equirect',width:source.width,height:source.height},
    view:plan.cam.settings,anchors:plan.points,sourceUp:plan.frame.up,sampling:plan.sampling},null,2)+'\n';
}
