import {faceOf} from './cube-faces.js';
import {dot} from './vector.js';
// 视线与立方体求交：命中面、该面未旋转原图中的列与行。
export function cubeLocate(source,ray){
  const face=faceOf(ray),frame=source.frames[face],normal=dot(ray,frame.n);
  const u=(dot(ray,frame.c)/normal+1)/2,v=(dot(ray,frame.r)/normal+1)/2,size=source.size;
  return {face,column:Math.min(size-1,Math.max(0,Math.floor(u*size))),row:Math.min(size-1,Math.max(0,Math.floor(v*size)))};
}
export function cubeNearest(source,ray,out,offset){
  const {face,column,row}=cubeLocate(source,ray),data=source.faces[face].data,index=4*(row*source.size+column);
  for(let c=0;c<4;c++)out[offset+c]=data[index+c];
}
// 落出面外的纹素换算到相邻面：取纹素中心的三维点，投影回立方体后取最近纹素。
// 同一条公共边两侧的一一对应保证跨面连续；三角相接处由统一的选面顺序保证结果确定。
function texel(source,face,i,j,found){
  const size=source.size;
  if(i>=0&&i<size&&j>=0&&j<size){found.data=source.faces[face].data;found.index=4*(j*size+i);return;}
  const frame=source.frames[face],s=(2*(i+.5)-size)/size,t=(2*(j+.5)-size)/size;
  const point=[0,1,2].map(axis=>frame.n[axis]+s*frame.c[axis]+t*frame.r[axis]);
  const across=faceOf(point),target=source.frames[across],normal=dot(point,target.n);
  const clamp=value=>Math.min(size-1,Math.max(0,Math.round((value/normal+1)/2*size-.5)));
  const column=clamp(dot(point,target.c)),row=clamp(dot(point,target.r));
  found.data=source.faces[across].data;found.index=4*(row*size+column);
}
export function cubeBilinear(source,ray,out,offset){
  const face=faceOf(ray),frame=source.frames[face],normal=dot(ray,frame.n),size=source.size;
  const x=(dot(ray,frame.c)/normal+1)/2*size-.5,y=(dot(ray,frame.r)/normal+1)/2*size-.5;
  const i=Math.floor(x),j=Math.floor(y),dx=x-i,dy=y-j;
  const weights=[(1-dx)*(1-dy),dx*(1-dy),(1-dx)*dy,dx*dy],found={data:null,index:0};
  let sum=0,red=0,green=0,blue=0,k=0;
  for(const [ci,cj] of [[i,j],[i+1,j],[i,j+1],[i+1,j+1]]){
    texel(source,face,ci,cj,found);
    const alpha=found.data[found.index+3]*weights[k++];
    sum+=alpha;red+=alpha*found.data[found.index];green+=alpha*found.data[found.index+1];blue+=alpha*found.data[found.index+2];
  }
  out[offset]=sum?red/sum:0;out[offset+1]=sum?green/sum:0;out[offset+2]=sum?blue/sum:0;out[offset+3]=sum;
}
