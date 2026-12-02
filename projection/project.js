import {lookup} from './lookup.js';
import {bilinear} from './bilinear.js';
import {nearest} from './nearest.js';
export function project(source,plan){
  const {width,height}=plan.cam.settings;
  const pixels=new Uint8ClampedArray(width*height*4);
  const sample=plan.sampling==='nearest'?nearest:bilinear;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const [u,v]=lookup(plan,x,y);sample(source,u,v,pixels,4*(y*width+x));
  }
  return {width,height,pixels};
}
