import {locate} from './frame.js';
import {degrees, mod} from './angle.js';

// 交接地标：地标固定在源图方位上，编号一经分配不再漂移，排序只是显示顺序。
// 每个地标保存源图归一化坐标、源像素行列、经纬度与在最近一次冻结成片上的
// 落点。已有地标移出画面时不删除，保留并写明原因。

const LIMIT=512;
const round=(n,d=4)=>Math.round(n*10**d)/10**d;
const norm=n=>Math.max(0,Math.min(1,n));

// 新增一枚地标；u 取最近一圈的 0–1 表示，v 钳在 0–1。
// 编号从 1 递增且删除后不复用，保证交接记录里的编号稳定。
export function addMark(marks,u,v){
  if(!Array.isArray(marks))throw Error('地标记录无效。');
  if(!Number.isFinite(u)||!Number.isFinite(v))throw Error('地标需要有限的源图坐标。');
  if(marks.length>=LIMIT)throw Error(`地标最多 ${LIMIT} 个。`);
  const next=marks.reduce((max,m)=>Math.max(max,m.id),0)+1;
  return [...marks,{id:next,u:mod(u,1),v:norm(v)}];
}

// 删除指定编号；其余编号一律保持原样，绝不重排。
export function removeMark(marks,id){
  const kept=marks.filter(m=>m.id!==id);
  if(kept.length===marks.length)throw Error(`没有编号 ${id} 的地标。`);
  return kept;
}

// 按编号升序的固定显示顺序（只影响展示，不改变 id）。
export const order=marks=>[...marks].sort((a,b)=>a.id-b.id);

// 给每枚地标补上源像素、经纬度和在给定成片上的落点状态。
// 落点状态：inside（画内，含贴着边）、outside（画外）、behind（镜头背后）、unknown（未生成切图）。
export function resolve(marks,source,plan){
  return order(marks).map(m=>{
    // 经度按整圈归一：接缝两侧的等价表示落在同一源列。
    const lon=mod(m.u,1);
    const column=Math.min(source.width-1,Math.max(0,Math.floor(lon*source.width)));
    const row=Math.min(source.height-1,Math.max(0,Math.floor(m.v*source.height)));
    const where=plan?locate(plan,source,m.u,m.v):{state:'unknown'};
    const shown=Number.isFinite(where.x);
    return {
      id:m.id,u:round(m.u),v:round(m.v),column,row,
      longitude:round(degrees((lon-.5)*2*Math.PI)),latitude:round(degrees((.5-m.v)*Math.PI)),
      state:where.state,x:shown?round(where.x,3):null,y:shown?round(where.y,3):null,
      angle:where.angle!==undefined?round(where.angle,3):null,
      border:where.state==='inside'?where.border:false,
    };
  });
}

// 交接时逐枚写出：画内地标带落点，画外与镜头背后的地标保留源图方位并写明原因。
export function handoff(marks,source,plan){
  return resolve(marks,source,plan).map(m=>{
    // 画内地标给出落点；画外或镜头背后的地标保留源图方位，并写明移出原因。
    const base={id:m.id,u:m.u,v:m.v,column:m.column,row:m.row,
      longitude:m.longitude,latitude:m.latitude,state:m.state};
    if(m.state==='inside'){
      base.x=m.x;
      base.y=m.y;
      base.border=m.border;
    }else{
      base.reason=reason(m.state);
    }
    return base;
  });
}

const reason=state=>state==='behind'
  ?'移出画面：地标位于镜头背后，其源图方位无法进入本次成片。'
  :state==='outside'
    ?'移出画面：地标落在本次画幅之外，源图方位仍保留。'
    :'尚未生成切图，落点待定。';


