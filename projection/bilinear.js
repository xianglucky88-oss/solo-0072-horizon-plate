import {indexOf} from './grid-index.js';
export function bilinear(source,u,v,out,offset){
  const x=u*source.width-.5,y=v*source.height-.5;
  const i=Math.floor(x),j=Math.floor(y), dx=x-i,dy=y-j;
  const r=source.data;
  const corners=[indexOf(source,i,j),indexOf(source,i+1,j),indexOf(source,i,j+1),indexOf(source,i+1,j+1)];
  const weights=[(1-dx)*(1-dy),dx*(1-dy),(1-dx)*dy,dx*dy];
  let sum=0, red=0, green=0, blue=0;
  for(let k=0;k<4;k++){
    const index=corners[k], alpha=r[index+3]*weights[k];
    sum+=alpha; red+=alpha*r[index]; green+=alpha*r[index+1]; blue+=alpha*r[index+2];
  }
  out[offset]=sum?red/sum:0;out[offset+1]=sum?green/sum:0;out[offset+2]=sum?blue/sum:0;out[offset+3]=sum;
}
