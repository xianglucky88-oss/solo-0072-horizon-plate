import {cross,dot,unit} from './vector.js';
export function worldFrame(up){
  const origin=Math.abs(dot(up,[0,0,1]))>.98?[1,0,0]:[0,0,1];
  const east=unit(cross(up,origin));
  return {east,up,forward:unit(cross(east,up))};
}
export function toSource(frame,ray){
  return [0,1,2].map(i=>frame.east[i]*ray[0]+frame.up[i]*ray[1]+frame.forward[i]*ray[2]);
}
