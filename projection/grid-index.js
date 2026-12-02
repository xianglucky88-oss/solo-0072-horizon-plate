import {mod} from './angle.js';
export function indexOf(raster,x,y){
  return 4*(Math.min(raster.height-1,Math.max(0,y))*raster.width+mod(x,raster.width));
}
