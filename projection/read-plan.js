import {createPlan} from './plan.js';
import {camera} from './camera.js';
import {anchorPair} from './anchors.js';
import {locate} from './frame.js';
import {unit} from './vector.js';

// 读取交接记录：恢复画幅、校平标记、采样方案与地标。
// 地标落点若与记录自身的批准取景及源图地标矛盾，逐条列出编号并拒绝整套记录，
// 调用方保留正在使用的取景。没有地标的旧记录（version 1）照样可用。
const STATES=['inside','outside','behind'];
const D=1000;
const round=n=>Math.round(n*D)/D;
const label=state=>({inside:'画内',outside:'画外',behind:'镜头背后'})[state]??state;

export function readPlan(text,source){
  let data;
  try{data=JSON.parse(text);}catch{throw Error('记录不是有效的 JSON。');}
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('记录格式无效。');
  if(data.projection!==undefined&&data.projection!=='rectilinear')throw Error('记录不是透视取景记录。');
  if(!data.view||typeof data.view!=='object')throw Error('记录缺少画幅。');
  const settings={};
  for(const key of ['yaw','pitch','fov','width','height'])settings[key]=data.view[key];
  camera(settings);
  const sampling=data.sampling===undefined?'bilinear':data.sampling;
  if(!['nearest','bilinear'].includes(sampling))throw Error('记录中的采样方式无效。');
  const anchors=data.anchors==null?null:anchorPair(data.anchors);
  // 记录可能带基准向量：有标记时用它核对，没有标记时沿用它重建画幅。
  let up=null;
  if(Array.isArray(data.sourceUp)){
    if(data.sourceUp.length!==3||data.sourceUp.some(n=>!Number.isFinite(n)))
      throw Error('记录中的源图基准向量无效。');
    const n=Math.hypot(...data.sourceUp);
    if(n<1e-6)throw Error('记录中的源图基准向量长度为 0。');
    up=unit(data.sourceUp);
  }
  if(data.source&&(data.source.width!==source.width||data.source.height!==source.height))
    throw Error(`记录对应的全景为 ${data.source.width}×${data.source.height}，与当前 ${source.width}×${source.height} 不同，请在同一全景上重开。`);

  const raw=data.marks??data.landmarks;
  if(raw===undefined||raw===null)return {view:settings,anchors,sampling,sourceUp:up,marks:[]};
  if(!Array.isArray(raw))throw Error('记录中的地标不是列表。');

  const seen=new Set(), marks=[];
  for(const item of raw){
    if(!item||typeof item!=='object')throw Error('记录中有无法识别的地标。');
    const id=item.id;
    if(!Number.isInteger(id)||id<1)throw Error('记录的每个地标都要有正整数编号。');
    if(seen.has(id))throw Error(`编号 ${id} 在记录中重复出现。`);
    seen.add(id);
    const u=item.u, v=item.v;
    if(!Number.isFinite(u)||!Number.isFinite(v)||u<0||u>1||v<0||v>1)
      throw Error(`编号 ${id} 的源图坐标不在 0–1 内。`);
    // 记录可能按四舍五入写出；放宽到源图半像素仍算同一地标。
    if(item.state!==undefined&&!STATES.includes(item.state))
      throw Error(`编号 ${id} 的落点状态无法识别。`);
    if(item.column!==undefined&&(!Number.isInteger(item.column)||item.column<0||item.column>=source.width))
      throw Error(`编号 ${id} 的源列超出全景。`);
    if(item.row!==undefined&&(!Number.isInteger(item.row)||item.row<0||item.row>=source.height))
      throw Error(`编号 ${id} 的源行超出全景。`);
    marks.push({id,u,v,claimed:item});
  }

  // 有标记时基准由标记重新校平得出，记录里的 sourceUp 必须与之一致。
  const plan=createPlan(settings,anchors,sampling,anchors?null:up);
  if(anchors&&up){
    const diff=Math.hypot(...plan.frame.up.map((n,i)=>n-up[i]));
    if(diff>1e-3)throw Error('记录中的校平标记与源图基准向量不一致，请重新校平。');
  }
  const conflicts=[];
  for(const {id,u,v,claimed} of marks){
    const where=locate(plan,source,u,v);
    const stateConflict=claimed.state!==undefined&&claimed.state!==where.state;
    const hasLanding=where.state==='inside'&&Number.isFinite(claimed.x)&&Number.isFinite(claimed.y);
    if(claimed.state==='inside'&&!(Number.isFinite(claimed.x)&&Number.isFinite(claimed.y))){
      conflicts.push({id,reason:'记录标为画内，却没有成片落点，无法核对'});
    }else if(stateConflict){
      conflicts.push({id,reason:`记录称该地标${label(claimed.state)}，按批准的取景和源图坐标应为${label(where.state)}`});
    }else if(hasLanding){
      const delta=Math.hypot(where.x-claimed.x,where.y-claimed.y);
      if(delta>0.5)conflicts.push({id,reason:`记录落点 (${round(claimed.x)}, ${round(claimed.y)}) 与批准取景的落点 (${round(where.x)}, ${round(where.y)}) 相差 ${round(delta)} 像素`});
    }
  }
  if(conflicts.length)return {conflicts,view:null};
  return {view:settings,anchors,sampling,sourceUp:up,marks:marks.map(({id,u,v})=>({id,u,v}))};
}
