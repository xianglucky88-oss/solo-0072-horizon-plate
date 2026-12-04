import {toRay,toUV} from '../projection/sphere.js';
import {frozenRay} from './frozen.js';

// 地标记录：role='center' 为确认地标（必须吻合），'ordinary' 为普通地标（可能误标）。
// 坐标均为像素，同时给出所在画面的宽高，便于按给定像素误差核对。
export function normalizeLandmark(mark,outputSize){
  const role=mark.role==='center'?'center':'ordinary';
  const kind=mark.kind==='reverse'?'reverse':'forward';
  const out={role,kind,name:mark.name??(role==='center'?'中心锚':'普通地标')};
  if(kind==='forward'){ // 批准成片像素 → 对应源图位置
    const {x,y}=mark;
    if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>=outputSize.width||y>=outputSize.height)
      throw Error(`地标「${out.name}」的成片像素超出画幅。`);
    if(!Array.isArray(mark.sourceUV)||mark.sourceUV.length!==2)throw Error(`地标「${out.name}」缺少源图位置。`);
    // 保留亚像素坐标（例如光心落在像素中心之间），避免取整引入几何偏差。
    out.x=x;out.y=y;out.sourceUV=mark.sourceUV.map(Number);
  }else{ // 源图位置 → 应出现在成片中的像素
    if(!Array.isArray(mark.sourceUV)||mark.sourceUV.length!==2)throw Error(`地标「${out.name}」缺少源图位置。`);
    out.sourceUV=mark.sourceUV.map(Number);
    if(mark.x!==undefined){out.x=mark.x;out.y=mark.y;}
  }
  if(out.sourceUV.some(n=>!Number.isFinite(n)||n<0||n>1))throw Error(`地标「${out.name}」源图位置越界。`);
  return out;
}

// 冻结相机下，成片像素对应的源图 UV（正方向：成片 → 源图）。
export function predictSourceUV(frozen,x,y){
  return toUV(frozenRay(frozen,x,y));
}
// 冻结相机下，源图射线投影回成片的像素（反方向：源图 → 成片）；落在画面后或视野外返回 null。
export function predictOutputPixel(frozen,ray){
  const {forward,right,up}=frozen;
  const w=forward.reduce((s,n,i)=>s+n*ray[i],0);
  if(w<=1e-9)return null;
  const h=right.reduce((s,n,i)=>s+n*ray[i],0)/w;
  const v=up.reduce((s,n,i)=>s+n*ray[i],0)/w;
  const x=(h/frozen.tan+1)*frozen.width/2-.5;
  const y=(frozen.height/frozen.width-v/frozen.tan)*frozen.width/2-.5;
  if(x<-.5||x>frozen.width-.5||y<-.5||y>frozen.height-.5)return null;
  return {x,y};
}

function uvDistance(a,b){
  // 经度方向带周期性，跨接缝时取最短距离。
  const du=Math.min(Math.abs(a[0]-b[0]),1-Math.abs(a[0]-b[0]));
  const dv=a[1]-b[1];
  return Math.hypot(du,dv);
}

// 按给定像素误差核对单个地标；tolerancePx 为成片像素误差，sourceTolerancePx 为源图像素误差。
export function evaluateLandmark(frozen,mark,tolerance){
  const {outputTolerancePx,sourceTolerancePx,outputWidth,sourceWidth}=tolerance;
  const outTol=outputTolerancePx/outputWidth;
  const srcTol=sourceTolerancePx/sourceWidth;
  let result;
  if(mark.kind==='forward'){
    const predicted=predictSourceUV(frozen,mark.x,mark.y);
    const dist=uvDistance(predicted,mark.sourceUV);
    result={direction:'forward',distance:dist*sourceWidth,tolerancePx:sourceTolerancePx,match:dist<=srcTol,predicted};
  }else{
    const ray=toRay(...mark.sourceUV);
    const pixel=predictOutputPixel(frozen,ray);
    if(mark.x===undefined){
      result={direction:'reverse',inFrame:pixel!==null,match:pixel!==null,predicted:pixel};
    }else{
      const dist=pixel?Math.hypot(pixel.x-mark.x,pixel.y-mark.y):Infinity;
      result={direction:'reverse',distance:dist,tolerancePx:outputTolerancePx,
        match:pixel!==null&&dist<=outTol,predicted:pixel};
    }
  }
  return {...result,role:mark.role,name:mark.name};
}

// 整单核对：确认地标全部吻合才可行；没有确认地标时不设硬约束，由调用方按普通点命中数判定。
// 普通地标记录命中/误标，用于批内排序。
export function evaluateAll(frozen,landmarks,tolerance){
  const details=landmarks.map(m=>evaluateLandmark(frozen,m,tolerance));
  const confirmed=details.filter(d=>d.role==='center');
  const ordinary=details.filter(d=>d.role==='ordinary');
  const hardOK=confirmed.length?confirmed.every(d=>d.match):true;
  return {
    feasible:hardOK,
    confirmedHits:confirmed.filter(d=>d.match).length,
    confirmedFailures:confirmed.filter(d=>!d.match),
    ordinaryHits:ordinary.filter(d=>d.match).length,
    ordinaryMismatches:ordinary.filter(d=>!d.match),
    details,
  };
}
