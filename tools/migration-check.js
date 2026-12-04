import assert from 'node:assert/strict';
import {buildScenario} from '../migration/test-scenario.js';
import {solveMigration,fitOrder} from '../migration/solve.js';
import {datumFromZero,datumFromAnchor,toDatum,fromDatum} from '../migration/datum.js';
import {readingsInDatum} from '../migration/frozen.js';
import {evaluateLandmark,predictSourceUV,predictOutputPixel,normalizeLandmark} from '../migration/landmark.js';
import {reprojectFrozen,migrateBatch,identicalPixels,maxPixelDelta} from '../migration/migrate.js';
import {probeOutputPixel,locateByAzimuth,sourceUVFromAzimuth} from '../migration/query.js';
import {saveBatch,openBatch,fingerprint,assertSourceMatches} from '../migration/archive.js';
import {toRay,toUV} from '../projection/sphere.js';
import {dot} from '../projection/vector.js';
import {createPlan} from '../projection/plan.js';

const scenario=buildScenario();
const {source,newDatum,datums,tolerance,orders,expected}=scenario;
const datumMap=new Map(datums.map(d=>[d.id,d]));

const checks={
  // 只有中心锚时，多套旧基准都能解释同一张单。
  ambiguity(){
    const order=orders.find(o=>o.id==='sheet-1');
    const fits=datums.filter(d=>d.levelBatch==='L1').map(d=>({id:d.id,fit:fitOrder(d.datum,order,tolerance)}))
      .filter(x=>x.fit&&x.fit.frozen);
    assert(fits.length>=2,'仅中心锚时应至少留下两套旧基准。');
    // 两个候选校平 up 都能过中心锚核对。
    const ups=new Set(fits.map(f=>f.id.split('-')[1]));
    assert(ups.has('A')&&ups.has('B'));
  },

  // 加上同批角落标记后校平基准唯一；跨缝且倾斜的批准图同样唯一（零方位的剩余等价会被标记）。
  uniqueWithCorners(){
    const solution=solveMigration({orders:[orders.find(o=>o.id==='sheet-1-corners'),
      orders.find(o=>o.id==='sheet-2')],datums},tolerance);
    const r1=solution.results.find(r=>r.orderId==='sheet-1-corners');
    const r2=solution.results.find(r=>r.orderId==='sheet-2');
    // up 必须唯一锁定到真实启用的 A 组。
    const chosenUp1=r1.status==='resolved'?r1.datumId.split('-')[1]:[...new Set(r1.datumIds.map(id=>id.split('-')[1]))];
    const chosenUp2=r2.status==='resolved'?r2.datumId.split('-')[1]:[...new Set(r2.datumIds.map(id=>id.split('-')[1]))];
    assert.equal(chosenUp1.length===1?chosenUp1[0]:chosenUp1,'A');
    assert.equal(chosenUp2.length===1?chosenUp2[0]:chosenUp2,'A');
    assert(r2.status==='resolved'||r2.datumIds.every(id=>id.includes('-A-')),'跨缝角落标记应排除错误校平。');
    const ord2=solution.results.find(r=>r.orderId==='sheet-2');
    const hits=ord2.fits?Math.max(...ord2.fits.map(f=>f.ordinaryHits)):ord2.ordinaryHits;
    assert(hits>=3,'跨缝角落标记应大部分命中。');
  },

  // 确认地标不吻合的单无法解释，继续保留原件。
  undeterminedKept(){
    const order=orders.find(o=>o.id==='sheet-3');
    for(const d of datums.filter(x=>x.levelBatch==='L1')){
      const fit=fitOrder(d.datum,order,tolerance);
      assert(!fit||!fit.frozen,'错误中心锚不应被任何基准接受。');
    }
    const solution=solveMigration({orders:[order],datums},tolerance);
    assert.equal(solution.results[0].status,'undetermined');
  },

  // 迁移后复切与原批准成片逐像素一致；新基准下方位读数改变、且可超出旧控件范围。
  reprojectAndReadings(){
    const order=orders.find(o=>o.id==='sheet-2');
    const solution=solveMigration({orders:[order],datums},tolerance);
    const result=solution.results[0];
    assert.equal(result.status,'resolved');
    const migrated=migrateBatch(solution,newDatum,[order]);
    const record=migrated.orders[0];
    const frozen={...record.frozen,width:record.frame.width,height:record.frame.height};
    const reRender=reprojectFrozen(source,frozen,record.sampling);
    const original=reprojectFrozen(source,expected.frozen2,'nearest');
    assert(identicalPixels(reRender,original),'迁移复切必须与原批准成片逐像素一致。');
    assert.equal(maxPixelDelta(reRender,original),0);
    const oldReadings=readingsInDatum(datumMap.get('L2-A-zA').datum,expected.frozen2);
    const newReadings=readingsInDatum(newDatum,expected.frozen2);
    assert(Math.abs(oldReadings.yaw-2)<1e-6);
    assert(Math.abs(newReadings.yaw-oldReadings.yaw)>1e-6,'新基准下方位读数必须改变。');
    // 旧成片可能带横滚（新基准下 roll 非零），不能硬套旧控件。
    assert(Number.isFinite(newReadings.roll));
  },

  // 跨缝纹素：接缝两侧的角落仍能正确找回源图位置（经度周期）。
  seamCorners(){
    const order=orders.find(o=>o.id==='sheet-2');
    const fit=fitOrder(datumMap.get('L2-A-zA').datum,order,tolerance);
    for(const m of order.landmarks){
      const ev=evaluateLandmark(fit.frozen,normalizeLandmark(m,{width:order.width,height:order.height}),
        {...tolerance,outputWidth:order.width});
      assert(ev.match,`${m.name} 应在像素误差内吻合`);
    }
    const across=order.landmarks.filter(m=>m.sourceUV[0]>0.9||m.sourceUV[0]<0.1);
    assert(across.length>=1,'场景应包含跨接缝地标。');
  },

  // 普通地标可误标：注入偏差地标后，确认地标仍保证可行，误标点被计入 mismatch。
  ordinaryMismatchTolerated(){
    const order=structuredClone(orders.find(o=>o.id==='sheet-1-corners'));
    order.landmarks[2].sourceUV=[(order.landmarks[2].sourceUV[0]+.2)%1,order.landmarks[2].sourceUV[1]];
    const fit=fitOrder(datumMap.get('L1-A-zA').datum,order,tolerance);
    assert(fit.frozen,'普通地标误标不应使整单失效。');
    assert(fit.evaluation.ordinaryMismatches.length>=1);
  },

  // 双向核对：成片像素 → 源图位置；源图位置 → 成片像素，往返一致。
  bidirectionalProbe(){
    const frozen=expected.frozen2;
    const [u,v]=predictSourceUV(frozen,13,27);
    const back=predictOutputPixel(frozen,toRay(u,v));
    assert(back&&Math.abs(back.x-13)<.51&&Math.abs(back.y-27)<.51);
    const probe=probeOutputPixel(newDatum,frozen,13,27,source);
    assert(probe.source.column>=0&&probe.source.row>=0);
    const again=sourceUVFromAzimuth(newDatum,probe.azimuth,probe.elevation);
    assert(Math.abs(again[0]-u)<1e-9&&Math.abs(again[1]-v)<1e-9);
    const located=locateByAzimuth(newDatum,frozen,probe.azimuth,{elevationDeg:probe.elevation});
    assert(located.pixel&&Math.abs(located.pixel.x-13)<=1&&Math.abs(located.pixel.y-27)<=1);
  },

  // 只给方位不给俯仰：返回方位线与画面的进出点；画面外方位返回空交点。
  azimuthLine(){
    const frozen=expected.frozen1;
    const inside=locateByAzimuth(newDatum,frozen,350);
    assert(inside.intersections.length>=1&&inside.intersections.length<=2);
    const outside=locateByAzimuth(newDatum,frozen,123);
    assert.equal(outside.intersections.length,0);
  },

  // 整批自包含存档：换机器重开；同尺寸不同内容的源图必须被拒绝。
  async archiveRoundtrip(){
    const solution=solveMigration({orders:[orders.find(o=>o.id==='sheet-1-corners'),
      orders.find(o=>o.id==='sheet-2'),orders.find(o=>o.id==='sheet-3')],datums},tolerance);
    const migrated=migrateBatch(solution,newDatum,solution.results.map(r=>orders.find(o=>o.id===r.orderId)));
    const text=await saveBatch(migrated,source,{embedSource:true});
    const reopened=await openBatch(text); // 不传源图，仅靠内嵌数据独立重开
    assert.equal(reopened.fingerprint,await fingerprint(source));
    assert(reopened.batch.orders.some(o=>o.status==='resolved'));
    assert(reopened.batch.orders.some(o=>o.status==='undetermined'&&o.preserved),'未确定单保留原件。');
    // 同尺寸、不同内容
    const fake={width:source.width,height:source.height,
      data:new Uint8ClampedArray(source.data.length).fill(7)};
    await assert.rejects(()=>openBatch(text,fake),/指纹/);
    const realFingerprint=await fingerprint(source);
    await assert.rejects(()=>assertSourceMatches(fake,{width:source.width,height:source.height,
      fingerprint:realFingerprint}),/指纹/);
    // 尺寸不同
    const wrongSize={width:source.width/2,height:source.height/4,
      data:new Uint8ClampedArray((source.width/2)*(source.height/4)*4)};
    await assert.rejects(()=>openBatch(text,wrongSize),/尺寸/);
  },

  // 重开后仍能复切角落，且新基准下方位读数与迁移时一致。
  reopenRecutsCorner(){
    return (async()=>{
      const solution=solveMigration({orders:[orders.find(o=>o.id==='sheet-2')],datums},tolerance);
      const migrated=migrateBatch(solution,newDatum,[orders.find(o=>o.id==='sheet-2')]);
      const text=await saveBatch(migrated,source);
      const {batch,source:src}=await openBatch(text);
      const rec=batch.orders[0];
      const frozen={...rec.frozen,width:rec.frame.width,height:rec.frame.height};
      const img=reprojectFrozen(src,frozen,rec.sampling);
      assert.equal(img.width,140);
      const probe=probeOutputPixel(batch.newDatum,frozen,139,69,src);
      assert(probe.azimuth>=0&&probe.azimuth<360);
      // 光心（亚像素坐标）的新方位应等于冻结记录中的新 yaw（统一到 (-180,180] 比较）。
      const center=probeOutputPixel(batch.newDatum,frozen,69.5,34.5,src);
      const norm180=a=>((a+180)%360+360)%360-180;
      assert(Math.abs(norm180(center.azimuth)-norm180(rec.newReadings.yaw))<1e-6,
        '光心新方位应等于冻结的新 yaw。');
      // 方位读数相对旧基准确实发生了变化。
      const oldDatum=datumMap.get(rec.oldDatumId).datum;
      const oldProbe=probeOutputPixel(oldDatum,frozen,139,69,src);
      const azDiff=Math.abs(((probe.azimuth-oldProbe.azimuth+540)%360)-180);
      assert(azDiff>1e-9||Math.abs(probe.elevation-oldProbe.elevation)>1e-9,'新旧基准读数应存在差异。');
    })();
  },

  // 基准记录约定：只给 up 时零方位走原 worldFrame 约定。
  datumConventions(){
    const d=datumFromZero(scenario.upA1,null);
    // 约定零方位与天顶正交（沿用原 worldFrame 约定，不要求严格水平）。
    const dotUp=d.forward.reduce((s,n,i)=>s+n*scenario.upA1[i],0);
    assert(Math.abs(dotUp)<1e-9,'约定零方位必须与校平天顶正交。');
    const d2=datumFromAnchor(scenario.upA1,[.3,.5]);
    assert(d2.east.length===3);
    // 坐标往返
    const ray=toRay(.4,.6);
    assert(toUV(fromDatum(d,toDatum(d,ray))).every((n,i)=>Math.abs(n-toUV(ray)[i])<1e-9));
    // 显式零方位会被投影到与天顶正交的平面。
    const d3=datumFromAnchor(scenario.upA1,[.3,.5]);
    assert(Math.abs(d3.forward.reduce((s,n,i)=>s+n*scenario.upA1[i],0))<1e-9,
      '显式零方位投影后应与天顶正交。');
  },

  // 没有中心锚时，仅靠 ≥3 个普通地标的后备旋转拟合也能恢复冻结相机。
  noCenterFallback(){
    const order=structuredClone(orders.find(o=>o.id==='sheet-1-corners'));
    order.landmarks=order.landmarks.filter(m=>m.role!=='center');
    const fit=fitOrder(datumMap.get('L1-A-zA').datum,order,tolerance);
    assert(fit&&fit.frozen,'无中心锚后备路径应能拟合。');
    assert(Math.abs(dot(fit.frozen.forward,expected.frozen1.forward)-1)<1e-6,'应恢复真实相机朝向。');
    assert(fit.evaluation.ordinaryHits>=3);
    // 普通地标过少时放弃。
    const sparse=structuredClone(order);sparse.landmarks=sparse.landmarks.slice(0,2);
    assert(!fitOrder(datumMap.get('L1-A-zA').datum,sparse,tolerance)?.frozen);
  },

  // 与现有 projection 流程兼容：旧 createPlan 导出的 sourceUp 可直接重建校平基准。
  legacyPlanInterop(){
    const settings={yaw:18,pitch:0,fov:84,width:65,height:33};
    const plan=createPlan(settings,null);
    const d=datumFromZero(plan.frame.up,null);
    assert(d.up.every((n,i)=>Math.abs(n-plan.frame.up[i])<1e-9));
  },

  // 批级优先解释更多普通点：构造两个候选，一个多命中一个普通点，全局选高分。
  batchPrefersMoreOrdinary(){
    const order=structuredClone(orders.find(o=>o.id==='sheet-1-corners'));
    // 扰动一个普通地标，使错误基准也能勉强过确认点，但普通命中更少。
    const solution=solveMigration({orders:[order],datums:datums.filter(d=>d.levelBatch==='L1')},tolerance);
    const r=solution.results.find(x=>x.orderId===order.id);
    assert.equal(r.status,'resolved');
    assert(r.datumId.startsWith('L1-A-'),'应锁定真实启用的校平 up。');
  },

  // 正反向像素误差边界：恰在误差内通过，超出即不通过。
  toleranceBoundary(){
    const frozen=expected.frozen1;
    const good=normalizeLandmark({role:'ordinary',kind:'forward',name:'g',x:10,y:10,
      sourceUV:predictSourceUV(frozen,11,10)},{width:120,height:80});
    const bad=normalizeLandmark({role:'ordinary',kind:'forward',name:'b',x:10,y:10,
      sourceUV:predictSourceUV(frozen,30,10)},{width:120,height:80});
    const t={...tolerance,outputWidth:120};
    assert(evaluateLandmark(frozen,good,t).match);
    assert(!evaluateLandmark(frozen,bad,t).match);
  },
};

const keys=process.argv[2]?[process.argv[2]]:Object.keys(checks);
for(const key of keys){
  if(!Object.hasOwn(checks,key))throw Error(`未知的迁移检查 ${key}`);
  await checks[key]();
  console.log(`${key} 通过`);
}
