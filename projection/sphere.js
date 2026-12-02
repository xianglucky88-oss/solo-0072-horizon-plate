import {dot} from './vector.js';
import {mod} from './angle.js';
export function toRay(u,v){
  const lon=(u-.5)*2*Math.PI, lat=(.5-v)*Math.PI;
  return [Math.sin(lon)*Math.cos(lat),Math.sin(lat),Math.cos(lon)*Math.cos(lat)];
}
export function toUV(ray){
  const [x,y,z]=ray;
  return [mod(.5+Math.atan2(x,z)/(2*Math.PI),1),.5-Math.asin(Math.max(-1,Math.min(1,y/Math.sqrt(dot(ray,ray)))))/Math.PI];
}
