import {mod} from './angle.js';
export function horizonV(up,u){
  const lon=(mod(u,1)-.5)*2*Math.PI;
  return .5+Math.atan2(up[0]*Math.sin(lon)+up[2]*Math.cos(lon),up[1])/Math.PI;
}
