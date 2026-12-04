import {dot,norm,unit} from '../projection/vector.js';
import {toRay,toUV} from '../projection/sphere.js';
import {toDatum,fromDatum} from './datum.js';
import {basisFromCenter,freezeCamera,frozenRay} from './frozen.js';
import {evaluateAll,predictSourceUV} from './landmark.js';

// 由成对方向估计旋转 R（使 R·q ≈ p），四元数特征向量法（Horn/Kabsch）。
// pairs 元素为 [q, p]：q 是基准坐标中的观测方向，p 是相机坐标中的理想成像方向。
function fitRotation(pairs){
  if(pairs.length<3)return null;
  // 相关矩阵 N=Σ p·qᵀ（p 相机理想方向在前，q 基准观测方向在后）；
  // Horn 四元数矩阵由 N 构造，最大特征向量给出满足 R·q=p 的旋转。
  const N=[[0,0,0],[0,0,0],[0,0,0]];
  for(const [q,p]of pairs)for(let i=0;i<3;i++)for(let j=0;j<3;j++)N[i][j]+=q[i]*p[j];
  // Horn 4x4 对称矩阵
  const H=[
    [N[0][0]+N[1][1]+N[2][2], N[1][2]-N[2][1],       N[2][0]-N[0][2],       N[0][1]-N[1][0]],
    [N[1][2]-N[2][1],         N[0][0]-N[1][1]-N[2][2], N[0][1]+N[1][0],       N[0][2]+N[2][0]],
    [N[2][0]-N[0][2],         N[0][1]+N[1][0],       -N[0][0]+N[1][1]-N[2][2], N[1][2]+N[2][1]],
    [N[0][1]-N[1][0],         N[0][2]+N[2][0],       N[1][2]+N[2][1],       -N[0][0]-N[1][1]+N[2][2]],
  ];
  // 幂迭代求最大特征向量
  let q=[1,0,0,0];
  for(let iter=0;iter<200;iter++){
    const nq=[0,1,2,3].map(i=>H[i].reduce((s,h,j)=>s+h*q[j],0));
    const m=Math.max(...nq.map(Math.abs))||1;
    const next=nq.map(x=>x/m);
    if(next.every((x,i)=>Math.abs(x-q[i])<1e-12)){q=next;break;}
    q=next;
  }
  const len=Math.hypot(...q);q=q.map(x=>x/len);
  const [w,x,y,z]=q;
  const R=[
    [1-2*(y*y+z*z), 2*(x*y-z*w),   2*(x*z+y*w)],
    [2*(x*y+z*w),   1-2*(x*x+z*z), 2*(y*z-x*w)],
    [2*(x*z-y*w),   2*(y*z+x*w),   1-2*(x*x+y*y)],
  ];
  // 正交性自检，退化配置直接放弃。
  for(let i=0;i<3;i++)if(Math.abs(norm(R[i])-1)>1e-6)return null;
  if(Math.abs(dot(R[0],R[1]))>1e-6||Math.abs(dot(R[0],R[2]))>1e-6||Math.abs(dot(R[1],R[2]))>1e-6)return null;
  return R;
}

// 无中心锚时的后备路径：≥3 地标整体拟合旋转与焦距，再检查无横滚残差。
function fitWithoutCenter(datum,order,tolerance){
  const pairs=[];
  for(const m of order.landmarks){
    if(m.kind!=='forward'||m.x===undefined)continue;
    const q=toDatum(datum,toRay(...m.sourceUV));
    const ndcX=(2*(m.x+.5)-order.width)/order.width;
    const ndcY=(order.height-2*(m.y+.5))/order.width;
    pairs.push({q,ndcX,ndcY});
  }
  if(pairs.length<3)return null;
  // 焦距 t 与旋转一起非线性；先用已知 t（记录 fov）或对 t 网格扫描。
  const tCandidates=[];
  if(order.fov)tCandidates.push(Math.tan(order.fov*Math.PI/360));
  for(let k=1;k<=48;k++)tCandidates.push(Math.tan((25+(120-25)*k/49)*Math.PI/360));
  let best=null;
  for(const t of tCandidates){
    const rotPairs=pairs.map(p=>[p.q,unit([p.ndcX*t,p.ndcY*t,1])]);
    const R=fitRotation(rotPairs);
    if(!R)continue;
    // 无横滚约束：相机 right 轴（R 第 0 行）在基准天顶方向上的分量应较小。
    // 后备路径只拿到像素级地标，阈值需容纳取整残差；超过则视为出现了旧控件不允许的横滚。
    const rollResidual=Math.abs(R[0][1]);
    if(rollResidual>0.08)continue;
    const basis={
      forward:fromDatum(datum,R[2]),right:fromDatum(datum,R[0]),up:fromDatum(datum,R[1]),
    };
    const frozen=freezeCamera({...basis,tan:t,width:order.width,height:order.height});
    const eval0=evaluateAll(frozen,order.landmarks,tolerance);
    // 无中心锚时没有确认地标，feasible 恒真；用普通点命中数与残差共同排序。
    const score=eval0.ordinaryHits*10-rollResidual-eval0.ordinaryMismatches.length*.01;
    if(!best||score>best.score)best={frozen,score,rollResidual,hits:eval0.ordinaryHits};
  }
  // 后备解释必须至少让多数普通地标在容差内命中，否则视为无法确定。
  if(best&&best.hits<Math.ceil(pairs.length/2))return null;
  return best?best.frozen:null;
}

// 用中心锚 + 基准构造无横滚三轴，并由普通地标最小二乘估计焦距（无记录 fov 时）。
function estimateTan(datum,basisCoords,order){
  const rows=[];
  for(const m of order.landmarks){
    if(m.role!=='ordinary'||m.kind!=='forward')continue;
    const q=toDatum(datum,toRay(...m.sourceUV));
    const w=dot(basisCoords.forward,q);
    if(w<=1e-6)continue;
    const h=dot(basisCoords.right,q)/w,v=dot(basisCoords.up,q)/w;
    const ndcX=(2*(m.x+.5)-order.width)/order.width;
    const ndcY=(order.height-2*(m.y+.5))/order.width;
    if(Math.abs(ndcX)>1e-9)rows.push([h/ndcX,1]);
    if(Math.abs(ndcY)>1e-9)rows.push([v/ndcY,1]);
  }
  if(!rows.length)return null;
  // 模型 a·t=b 的一元最小二乘：t = Σab / Σa²
  let sa=0,sab=0;
  for(const [a,b]of rows){sa+=a*a;sab+=a*b;}
  if(sa<1e-12)return null;
  const t=sab/sa;
  return Number.isFinite(t)&&t>0?t:null;
}

// 单个切图单在某个候选基准下的解释可行性。
export function fitOrder(datum,order,tolerance){
  const center=order.landmarks.find(m=>m.role==='center'&&m.kind==='forward');
  let frozen=null,derived={};
  if(center){
    const basis=basisFromCenter(datum,toRay(...center.sourceUV));
    derived.yaw=basis.yaw;derived.pitch=basis.pitch;
    // 旧视角控件允许范围只在解释旧单时约束（不能拿新坐标硬套）。
    if(Math.abs(basis.yaw)>360||Math.abs(basis.pitch)>89)return null;
    let t;
    if(order.fov){
      if(order.fov<25||order.fov>120)return null;
      t=Math.tan(order.fov*Math.PI/360);
    }else{
      t=estimateTan(datum,basis,order);
      if(t===null)return {reason:'缺少 fov 且普通地标不足以估计焦距。'};
    }
    const basisSrc={
      forward:fromDatum(datum,basis.forward),right:fromDatum(datum,basis.right),up:fromDatum(datum,basis.up),
    };
    frozen=freezeCamera({...basisSrc,tan:t,width:order.width,height:order.height});
  }else{
    frozen=fitWithoutCenter(datum,order,tolerance);
    if(!frozen)return null;
  }
  const eval0=evaluateAll(frozen,order.landmarks,tolerance);
  if(!eval0.feasible)return null;
  return {frozen,evaluation:eval0,...derived};
}

// 冻结相机是否几何相同（三轴与焦距一致）。零方位不同但同 up 的无横滚旧相机
// 会产生完全相同的冻结结果，属于等价解释而非真歧义。
function frozenEqual(a,b,eps=1e-9){
  if(Math.abs(a.tan-b.tan)>eps||a.width!==b.width||a.height!==b.height)return false;
  return ['forward','right','up'].every(k=>a[k].every((n,i)=>Math.abs(n-b[k][i])<=eps));
}

// 校平批 × 制作时段的联合枚举。同一校平批共用 up；同一时段共用零方位；时段可跨校平批。
// 输入：
//   levelBatches: [{id, upOptions:[[..]..]}]
//   periods:      [{id, zeroOptions:[[..]..]}]
//   datums:       [{id, levelBatch, period, datum}]  馆方记录给出的候选基准组合
//   orders:       [{id, levelBatch, period, width,height,fov?,landmarks:[..]}]
export function solveMigration(input,tolerance){
  const {orders,datums}=input;
  const byId=new Map(datums.map(d=>[d.id,d]));
  // 每个单枚举其可用候选基准，并折叠冻结相机几何等价的基准。
  const perOrder=orders.map(order=>{
    const candidates=datums.filter(d=>d.levelBatch===order.levelBatch&&d.period===order.period);
    const fits=[];
    for(const cand of candidates){
      const fit=fitOrder(cand.datum,order,tolerance);
      if(!fit||!fit.frozen)continue;
      const equivalent=fits.find(f=>frozenEqual(f.frozen,fit.frozen));
      const entry={datumId:cand.id,equivalentIds:[cand.id],frozen:fit.frozen,
        ordinaryHits:fit.evaluation.ordinaryHits,ordinaryTotal:
          fit.evaluation.details.filter(d=>d.role==='ordinary').length,
        confirmedFailures:fit.evaluation.confirmedFailures,
        ordinaryMismatches:fit.evaluation.ordinaryMismatches,
        yaw:fit.yaw,pitch:fit.pitch,details:fit.evaluation.details};
      if(equivalent){equivalent.equivalentIds.push(cand.id);continue;}
      fits.push(entry);
    }
    return {order,fits};
  });
  // 全局枚举：每个 (校平批, 时段) 格选一个冻结等价组；逐单普通点命中汇总。
  // 没有任何候选基准能解释的单（如确认地标错误）不建格，稍后作为未确定单保留原件。
  const cells=new Map();
  for(const po of perOrder){
    if(!po.fits.length)continue;
    const key=`${po.order.levelBatch}|${po.order.period}`;
    if(!cells.has(key))cells.set(key,new Map());
    const cell=cells.get(key);
    for(const f of po.fits){
      if(!cell.has(f.datumId))cell.set(f.datumId,{datumId:f.datumId,equivalentIds:f.equivalentIds,orders:[]});
      cell.get(f.datumId).orders.push({orderId:po.order.id,...f});
    }
  }
  const cellOptions=[...cells.values()].map(m=>[...m.values()]);
  // 可解释的单必须全部被某个等价组覆盖。
  const coverable=new Set(perOrder.filter(po=>po.fits.length).map(po=>po.order.id));
  let bestScore=-Infinity,bestAssignments=[];
  const walk=(idx,choice)=>{
    if(idx===cellOptions.length){
      let score=0;
      const flat=new Map();
      for(const c of choice)for(const o of c.orders){flat.set(o.orderId,o);score+=o.ordinaryHits;}
      for(const id of coverable)if(!flat.has(id))return; // 可解释的单必须全部覆盖
      if(score>bestScore){bestScore=score;bestAssignments=[choice.map(c=>({...c}))];}
      else if(score===bestScore)bestAssignments.push(choice.map(c=>({...c})));
      return;
    }
    for(const option of cellOptions[idx])walk(idx+1,[...choice,option]);
  };
  walk(0,[]);
  // 汇总每单的分歧与可补查角落。
  const results=perOrder.map(po=>{
    const versions=bestAssignments.length?bestAssignments.flatMap(a=>a).filter(a=>
      a.orders.some(o=>o.orderId===po.order.id)).map(a=>a.orders.find(o=>o.orderId===po.order.id)):[];
    const unique=versions.length&&versions.every(v=>frozenEqual(v.frozen,versions[0].frozen));
    if(!po.fits.length)return {orderId:po.order.id,status:'undetermined',reason:'没有候选基准通过确认地标核对。',fits:[]};
    if(!versions.length)return {orderId:po.order.id,status:'undetermined',reason:'该单在最优批解释中无法满足。'};
    if(!unique){
      const datumIds=[...new Set(versions.map(v=>v.datumId))];
      return {orderId:po.order.id,status:'ambiguous',datumIds,
        reason:`冻结相机不同的基准 ${datumIds.join('、')} 均与现有地标相容。`,
        divergent:versions.map(v=>({datumId:v.datumId,
          // 可补查的角落：给出每个候选基准下四角对应的源图位置，供馆方再核一处地标。
          corners:[[0,0],[po.order.width-1,0],[0,po.order.height-1],[po.order.width-1,po.order.height-1]]
            .map(([x,y])=>({x,y,sourceUV:predictSourceUV(v.frozen,x,y)})),
          ordinaryMismatches:v.ordinaryMismatches.map(m=>({name:m.name,predicted:m.predicted}))})),
        fits:po.fits};
    }
    const chosen=versions[0];
    const equivalentIds=[...new Set(versions.flatMap(v=>v.equivalentIds||[v.datumId]))];
    return {orderId:po.order.id,status:'resolved',datumId:chosen.datumId,equivalentIds,
      frozen:chosen.frozen,
      ordinaryHits:chosen.ordinaryHits,ordinaryTotal:chosen.ordinaryTotal,
      ordinaryMismatches:chosen.ordinaryMismatches,yaw:chosen.yaw,pitch:chosen.pitch};
  });
  return {score:bestScore===-Infinity?0:bestScore,results,
    assignmentCount:bestAssignments.length,
    datumById:new Map(datums.map(d=>[d.id,d]))};
}
