import {cross,dot,norm,unit} from '../projection/vector.js';
import {toRay} from '../projection/sphere.js';

// 取景基准：在源图原生坐标中表达的正交架（east, up, forward）。
// forward 即零方位（yaw=0）所指的球面方向；up 为校平得到的天顶。
const EPS=1e-9;
export function datumFromFrame(frame){
  const {east,up,forward}=frame;
  for(const v of [east,up,forward])
    if(!Array.isArray(v)||v.length!==3||v.some(n=>!Number.isFinite(n)))throw Error('基准向量必须是三维有限向量。');
  if(Math.abs(norm(east)-1)>1e-6||Math.abs(norm(up)-1)>1e-6||Math.abs(norm(forward)-1)>1e-6)
    throw Error('基准向量必须为单位向量。');
  if(Math.abs(dot(east,up))>1e-6||Math.abs(dot(east,forward))>1e-6||Math.abs(dot(up,forward))>1e-6)
    throw Error('基准各轴必须相互正交。');
  const handed=cross(east,up);
  if(handed.some((n,i)=>Math.abs(n-forward[i])>1e-6))throw Error('基准必须为右手正交架。');
  return {east:[...east],up:[...up],forward:[...forward]};
}

// 仅给定校平天顶时，严格沿用原 worldFrame 约定生成零方位（馆方约定记录）。
// 原 worldFrame：east=unit(up×origin)、forward=unit(east×up)。
export function conventionZero(up){
  const origin=Math.abs(dot(up,[0,0,1]))>.98?[1,0,0]:[0,0,1];
  const east=unit(cross(up,origin));
  return unit(cross(east,up));
}

// 由校平天顶与零方位射线建立基准；zeroRay 为 null 时走原约定。
export function datumFromZero(up,zeroRay){
  const u=unit(up);
  if(norm(u)<EPS)throw Error('校平天顶无效。');
  let forward;
  if(zeroRay===null||zeroRay===undefined){
    forward=conventionZero(u);
  }else{
    if(!Array.isArray(zeroRay)||zeroRay.length!==3||zeroRay.some(n=>!Number.isFinite(n)))
      throw Error('零方位射线必须是三维有限向量。');
    forward=zeroRay.map((n,i)=>n-u[i]*dot(zeroRay,u)); // 投影到地平面
    if(norm(forward)<0.05)throw Error('零方位方向近乎天顶，无法确定水平朝向。');
    forward=unit(forward);
  }
  const east=unit(cross(u,forward)); // east = up × forward
  return datumFromFrame({east,up:u,forward});
}

// 馆方记录里的零方位可能以源图 (u,v) 给出，先转为球面射线。
export function datumFromAnchor(up,zeroUV){
  return datumFromZero(up,zeroUV===null?null:toRay(...zeroUV));
}

// 源图原生射线 → 基准坐标 [east, up, forward]。
export function toDatum(datum,ray){
  return [dot(ray,datum.east),dot(ray,datum.up),dot(ray,datum.forward)];
}
// 基准坐标 → 源图原生射线。
export function fromDatum(datum,coords){
  return [0,1,2].map(i=>datum.east[i]*coords[0]+datum.up[i]*coords[1]+datum.forward[i]*coords[2]);
}
export function datumEqual(a,b,eps=1e-9){
  return ['east','up','forward'].every(k=>a[k].every((n,i)=>Math.abs(n-b[k][i])<=eps));
}
// 存档中的基准记录必须通过正交架校验后才能恢复，防止损坏/篡改的记录参与复切。
export function restoreDatum(record){
  return datumFromFrame(record);
}
// 两个基准之间的坐标换算（旧基准坐标 → 新基准坐标），供读数换算使用。
export function rebaseCoords(oldDatum,newDatum,coords){
  return toDatum(newDatum,fromDatum(oldDatum,coords));
}
