import {createPlan} from '../projection/plan.js';
import {footprint} from '../projection/footprint.js';
import {lookup} from '../projection/lookup.js';

const W=360,H=180;
const VIEW={yaw:0,pitch:0,fov:84,width:65,height:33};
const cases=[
  ['正对',{...VIEW}],
  ['斜向天顶',{...VIEW,yaw:18,pitch:74,fov:110,width:96,height:64}],
  ['横向跨缝',{...VIEW,yaw:0,pitch:0,fov:110,width:96,height:64}],
  ['接缝正中',{...VIEW,yaw:0,pitch:0,fov:120,width:96,height:64}],
  ['大俯仰',{...VIEW,yaw:200,pitch:60,fov:100,width:80,height:60}],
  ['天顶上方',{...VIEW,yaw:300,pitch:80,fov:60,width:80,height:80}],
  ['窄画幅',{...VIEW,yaw:5,pitch:10,fov:25,width:32,height:32}],
];

const edgeSamples=(plan,e,n=4000)=>{
  const {width:vw,height:vh}=plan.cam.settings, pts=[];
  for(let k=0;k<=n;k++){
    const t=k/n;
    const xy=[[t*vw-.5,-.5],[vw-.5,t*vh-.5],[(1-t)*vw-.5,vh-.5],[-.5,(1-t)*vh-.5]][e];
    const [u,v]=lookup(plan,xy[0],xy[1]);
    pts.push({u,x:u*W,y:v*H});
  }
  return pts;
};

const dist=(p,a,b)=>{
  const dx=b.x-a.x,dy=b.y-a.y,den=dx*dx+dy*dy;
  const t=den?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/den)):0;
  return Math.hypot(p.x-(a.x+t*dx),p.y-(a.y+t*dy));
};

let worst=0,worstCase='';
for(const [name,settings] of cases){
  const plan=createPlan(settings,null), {segments}=footprint(plan,W,H);
  let localWorst=0;
  for(let e=0;e<4;e++){
    const mine=segments.filter(s=>s.edge===e);
    if(!mine.length)throw Error(`${name} 缺少第 ${e} 条边`);
    for(const p of edgeSamples(plan,e)){
      let best=Infinity;
      for(const seg of mine)for(let i=1;i<seg.length;i++){
        for(const shift of [-W,0,W])best=Math.min(best,dist({x:p.x+shift,y:p.y},seg[i-1],seg[i]));
      }
      localWorst=Math.max(localWorst,best);
    }
  }
  // 反向检查：折线上的点也应贴近真实边线，杜绝凭空横连
  for(const seg of segments){
    for(const p of seg){
      let best=Infinity;
      for(const q of edgeSamples(plan,seg.edge,400))for(const shift of [-W,0,W])
        best=Math.min(best,Math.hypot(p.x-(q.x+shift),p.y-q.y));
      if(best>1)throw Error(`${name} 的边线偏离实际画面 ${best.toFixed(2)} 像素（${JSON.stringify(p)}）`);
    }
  }
  console.log(name,'段数',segments.length,'最大偏差',localWorst.toFixed(3),'像素');
  if(localWorst>worst){worst=localWorst;worstCase=name;}
}
if(worst>=1)throw Error(`边线偏差 ${worst.toFixed(2)} 像素超过一像素（${worstCase}）`);
console.log(`边线跟随检查通过，最差 ${worst.toFixed(2)} 像素`);
