import {degrees} from './angle.js';
import {lookup} from './lookup.js';
import {toUV} from './sphere.js';
import {viewRay} from './view-ray.js';
import {toSource} from './world-frame.js';
import {cubeLocate} from './cube-sample.js';
export function describe(plan,source,x,y){
  if(source.kind==='cube'){
    const ray=toSource(plan.frame,viewRay(plan.cam,x,y));
    const {face,column,row}=cubeLocate(source,ray),[u,v]=toUV(ray);
    return {face,column,row,longitude:degrees((u-.5)*2*Math.PI),latitude:degrees((.5-v)*Math.PI)};
  }
  const [u,v]=lookup(plan,x,y);
  return {column:Math.min(source.width-1,Math.floor(u*source.width)),row:Math.min(source.height-1,Math.floor(v*source.height)),
    longitude:degrees((u-.5)*2*Math.PI),latitude:degrees((.5-v)*Math.PI)};
}
