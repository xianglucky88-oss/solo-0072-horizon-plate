import {degrees} from './angle.js';
import {lookup} from './lookup.js';
export function describe(plan,source,x,y){
  const [u,v]=lookup(plan,x,y);
  return {column:Math.min(source.width-1,Math.floor(u*source.width)),row:Math.min(source.height-1,Math.floor(v*source.height)),
    longitude:degrees((u-.5)*2*Math.PI),latitude:degrees((.5-v)*Math.PI)};
}
