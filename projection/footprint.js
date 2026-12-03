import {lookup} from './lookup.js';
import {mod} from './angle.js';

const MAX_DEPTH=18;
const TOLERANCE=0.2;
const clamp=n=>Math.max(0,Math.min(1,n));

// 透视画幅的四条边在等距柱状源图上也是曲线。自适应细分把折线与实际透视
// 画面的偏差压在一个源像素以内；经度跨接缝时切成两段，不在源图上横连。
export function footprint(plan,width,height){
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)
    throw Error('源图尺寸无效。');
  const {width:viewWidth,height:viewHeight}=plan.cam.settings;
  const map=(x,y)=>{
    const [u,v]=lookup(plan,x,y);
    return {u:mod(u,1),v:clamp(v),x:mod(u,1)*width,y:clamp(v)*height};
  };
  const corners=[[-.5,-.5],[viewWidth-.5,-.5],[viewWidth-.5,viewHeight-.5],[-.5,viewHeight-.5]];
  const edges=[];
  for(let e=0;e<4;e++){
    const a=corners[e],b=corners[(e+1)%4];
    const points=[map(a[0],a[1])];
    // 用两等分与四等分的中点是否落在同一个位置判断曲线弯曲，跨度平直就收手。
    const dive=(x0,y0,p0,x1,y1,p1,depth)=>{
      if(depth>=MAX_DEPTH){points.push(p1);return;}
      const mx=(x0+x1)/2,my=(y0+y1)/2,mid=map(mx,my);
      const du=Math.abs(mod(mid.u-p0.u+.5,1)-.5),dv=Math.abs(mid.v-(p0.v+p1.v)/2);
      const straight=Math.hypot(du*width,dv*height)<=TOLERANCE;
      const q1=map((3*x0+x1)/4,(3*y0+y1)/4),q2=map((x0+3*x1)/4,(y0+3*y1)/4);
      const bend=Math.hypot(Math.abs(mod(mid.u-(q1.u+q2.u)/2+.5,1)-.5)*width,(mid.v-(q1.v+q2.v)/2)*height);
      if(straight&&bend<=TOLERANCE){points.push(p1);return;}
      dive(x0,y0,p0,mx,my,mid,depth+1);
      dive(mx,my,mid,x1,y1,p1,depth+1);
    };
    dive(a[0],a[1],points[0],b[0],b[1],map(b[0],b[1]),0);
    edges.push(points);
  }
  return {segments:cut(edges,width,height),width,height};
}

// 相邻两点经度跳了将近一整圈即跨接缝：在画幅边缘断开，接缝另一侧重新起笔。
function cut(edges,width,height){
  const segments=[];
  for(let edge=0;edge<edges.length;edge++){
    const points=edges[edge];
    let run=[points[0]];
    for(let i=1;i<points.length;i++){
      const q=points[i-1],p=points[i];
      if(Math.abs(p.u-q.u)<=.5){run.push(p);continue;}
      const upward=p.u>q.u;             // 经度下穿 0：从 0 一侧离开
      const span=upward?q.u+(1-p.u):(1-q.u)+p.u;
      const t=upward?q.u/span:(1-q.u)/span;
      const v=q.v+t*(p.v-q.v);
      run.push({u:upward?0:1,v,x:upward?0:width,y:v*height});
      if(run.length>1)segments.push(tag(run,edge));
      run=[{u:upward?1:0,v,x:upward?width:0,y:v*height},p];
    }
    if(run.length>1)segments.push(tag(run,edge));
  }
  return segments;
}

const tag=(points,edge)=>{Object.defineProperty(points,'edge',{value:edge,enumerable:false});return points;};
