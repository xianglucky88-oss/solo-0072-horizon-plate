import {indexOf} from './grid-index.js';
export function nearest(source,u,v,out,offset){
  const i=indexOf(source,Math.floor(u*source.width),Math.floor(v*source.height));
  for(let c=0;c<4;c++)out[offset+c]=source.data[i+c];
}
