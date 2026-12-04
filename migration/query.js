import {toUV,toRay} from '../projection/sphere.js';
import {frozenRay} from './frozen.js';
import {predictOutputPixel} from './landmark.js';
import {toDatum,fromDatum} from './datum.js';
import {degrees,mod,radians} from '../projection/angle.js';
import {dot} from '../projection/vector.js';

// 馆员用新基准点查成片地标：成片像素 → 新基准方位/俯仰 + 源图像素。
export function probeOutputPixel(newDatum,frozen,x,y,source){
  const ray=frozenRay(frozen,x,y);
  const [u,v]=toUV(ray);
  const c=toDatum(newDatum,ray);
  const azimuth=mod(degrees(Math.atan2(c[0],c[2])),360);
  const elevation=degrees(Math.asin(Math.max(-1,Math.min(1,c[1]/Math.hypot(...c)))));
  const out={u,v,azimuth,elevation};
  if(source)out.source={column:Math.min(source.width-1,Math.floor(u*source.width)),
    row:Math.min(source.height-1,Math.floor(v*source.height))};
  return out;
}

// 从地标的新方位找回原来像素：给定新基准方位角（度），给出该方位线进入/离开画面的像素。
// 若再给出源图俯仰或源 UV，则唯一锁定一个像素。
// 做法：把画面四角射线投影到新基准水平面，得到方位角凸多边形；方位射线与多边形边求交，
// 再沿边线性插值回像素坐标。对跨缝方位角（±180° 附近）做展开处理。
export function locateByAzimuth(newDatum,frozen,azimuthDeg,extra={}){
  const az=mod(radians(azimuthDeg),2*Math.PI);
  const W=frozen.width,H=frozen.height;
  const angleOf=(x,y)=>{
    const c=toDatum(newDatum,frozenRay(frozen,x,y));
    return Math.atan2(c[0],c[2]);
  };
  // 以目标方位为中心展开所有角度到 (-π,π] 邻域，避免跨 ±π 时多边形断裂。
  const unwrap=a=>{
    let d=mod(a-az+Math.PI,2*Math.PI)-Math.PI;
    return d;
  };
  // 沿四条画面边细分采样：方位角在边内可能因俯仰回折，角点极值不代表边内极值。
  const STEPS=128;
  const edgeDefs=[[[0,0],[W-1,0]],[[0,0],[0,H-1]],[[W-1,0],[W-1,H-1]],[[0,H-1],[W-1,H-1]]];
  const samples=[];
  let globalMin=Infinity,globalMax=-Infinity;
  for(const [[x0,y0],[x1,y1]]of edgeDefs){
    let prev=null;
    for(let k=0;k<=STEPS;k++){
      const tt=k/STEPS;
      const node={x:x0+(x1-x0)*tt,y:y0+(y1-y0)*tt,a:unwrap(angleOf(x0+(x1-x0)*tt,y0+(y1-y0)*tt))};
      if(prev){
        // 段内跨越 ±π 接缝时平移，保证沿边角度连续，极值与过零判定才可靠。
        const a=node.a;
        if(a-prev.a>Math.PI)node.a=a-2*Math.PI;
        else if(a-prev.a<-Math.PI)node.a=a+2*Math.PI;
        samples.push([prev,node]);
      }
      prev=node;
      globalMin=Math.min(globalMin,node.a);globalMax=Math.max(globalMax,node.a);
    }
  }
  const addPixel=(result)=>{
    if(extra.sourceUV){
      const pixel=predictOutputPixel(frozen,toRay(...extra.sourceUV));
      if(pixel)result.pixel={x:Math.round(pixel.x),y:Math.round(pixel.y)};
    }else if(Number.isFinite(extra.elevationDeg)){
      const el=radians(extra.elevationDeg);
      const ray=fromDatum(newDatum,[Math.sin(az)*Math.cos(el),Math.sin(el),Math.cos(az)*Math.cos(el)]);
      const pixel=predictOutputPixel(frozen,ray);
      if(pixel)result.pixel={x:Math.round(pixel.x),y:Math.round(pixel.y)};
    }
    return result;
  };
  // 目标方位落在画面方位锥内的充要条件：边界采样的真实极值覆盖 0。
  if(!(globalMin<=0&&0<=globalMax))return addPixel({azimuth:mod(azimuthDeg,360),intersections:[]});
  const intersections=[];
  for(const [p,q]of samples){
    const lo=Math.min(p.a,q.a),hi=Math.max(p.a,q.a);
    if(lo<=1e-12&&hi>=-1e-12){
      const denom=q.a-p.a;
      if(Math.abs(denom)<1e-12)continue;
      const t=-p.a/denom;
      if(t<0||t>1)continue;
      intersections.push({x:p.x+(q.x-p.x)*t,y:p.y+(q.y-p.y)*t});
    }
  }
  // 去重并钳到画面整数像素。
  const seen=new Set();
  const pixels=[];
  for(const p of intersections){
    const x=Math.max(0,Math.min(W-1,Math.round(p.x))),y=Math.max(0,Math.min(H-1,Math.round(p.y)));
    const key=`${x},${y}`;
    if(!seen.has(key)){seen.add(key);pixels.push({x,y});}
  }
  return addPixel({azimuth:mod(azimuthDeg,360),intersections:pixels});
}

// 便捷：从新基准方位读数直接反推源图位置（馆员反向核对）。
export function sourceUVFromAzimuth(newDatum,azimuthDeg,elevationDeg){
  const az=radians(azimuthDeg),el=radians(elevationDeg);
  const ray=fromDatum(newDatum,[Math.sin(az)*Math.cos(el),Math.sin(el),Math.cos(az)*Math.cos(el)]);
  return toUV(ray);
}
