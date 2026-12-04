// 立方体环境贴图的六面几何。
// 各面按站在立方体中心看到的前后左右上下辨认，坐标系与柱状全景一致：
// 前=+Z（经度 0），右=+X，上=+Y。左面靠前的边接正面左边，顶面靠前的边接正面上边。
export const FACES=['front','back','left','right','up','down'];
export const FACE_LABEL={front:'前',back:'后',left:'左',right:'右',up:'上',down:'下'};
export const DIRECTIONS={front:[0,0,1],back:[0,0,-1],left:[-1,0,0],right:[1,0,0],up:[0,1,0],down:[0,-1,0]};
// 规范朝向（旋转 0）：c=原图列方向，r=原图行方向，n=外法线；满足 c×(-r)=n。
export const FRAMES={
  front:{c:[1,0,0],r:[0,-1,0],n:[0,0,1]},
  back:{c:[-1,0,0],r:[0,-1,0],n:[0,0,-1]},
  left:{c:[0,0,1],r:[0,-1,0],n:[-1,0,0]},
  right:{c:[0,0,-1],r:[0,-1,0],n:[1,0,0]},
  up:{c:[1,0,0],r:[0,0,1],n:[0,1,0]},
  down:{c:[1,0,0],r:[0,0,-1],n:[0,-1,0]},
};
export const EDGES=['top','right','bottom','left'];
export const EDGE_LABEL={top:'上',right:'右',bottom:'下',left:'左'};
export const neg=v=>v.map(x=>-x);
export const sameVector=(a,b)=>a.every((x,i)=>x===b[i]);
// 交付图相对规范朝向顺时针（看图方向）旋转 k 个直角后的坐标架。
export function rotateFrame(frame,k){
  let c=[...frame.c],r=[...frame.r];
  for(let i=0;i<k;i++){const next=[neg(r),c];c=next[0];r=next[1];}
  return {c,r,n:frame.n};
}
// 原图边中点的三维方向（自立方体中心指向该边）。
export function edgeLocation(frame,edge){
  return edge==='top'?neg(frame.r):edge==='right'?frame.c:edge==='bottom'?frame.r:neg(frame.c);
}
// 原图边按端点顺序的走向：水平边自左端向右端，竖直边自上端向下端。
export function edgeDirection(frame,edge){
  return edge==='top'||edge==='bottom'?frame.c:frame.r;
}
// 视线落在公共边或角上时按前后左右上下的顺序选面。
export function faceOf(ray){
  const [x,y,z]=ray,ax=Math.abs(x),ay=Math.abs(y),az=Math.abs(z),m=Math.max(ax,ay,az);
  if(az===m)return z>0?'front':'back';
  if(ax===m)return x>0?'right':'left';
  return y>0?'up':'down';
}
