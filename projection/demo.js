import {raster} from './raster.js';
import {horizonV} from './horizon-line.js';
import {unit} from './vector.js';
export const demoUp=unit([.15,1,.2]);
export const demoAnchors=[.28,.58].map(u=>[u,horizonV(demoUp,u)]);
export function demo(){
  const width=720,height=360,data=new Uint8ClampedArray(width*height*4);
  for(let x=0;x<width;x++){
    const u=(x+.5)/width,horizon=horizonV(demoUp,u);
    const mountain=horizon-.07-.04*Math.cos(u*16*Math.PI)-.025*Math.cos(u*42*Math.PI);
    for(let y=0;y<height;y++){
      const v=(y+.5)/height;
      const band=v-horizon;
      const wave=Math.sin(225*v+10*Math.cos(6*Math.PI*u));
      const color= Math.abs(band)<.003?[247,219,151]:band>=0?[31+8*wave,91+19*wave,103+15*wave]:
        v>mountain?[52,83,92]:[64+240*v,121+172*v,158+135*v];
      if(Math.min(x%60,60-x%60)<1&&Math.abs(band)<.14)color.splice(0,3,232,224,176);
      data.set([...color,255],4*(y*width+x));
    }
  }
  return raster(width,height,data);
}
