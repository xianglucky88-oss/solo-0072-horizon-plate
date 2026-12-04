import {restoreDatum} from '../migration/datum.js';
import {solveMigration} from '../migration/solve.js';
import {migrateBatch,reprojectFrozen} from '../migration/migrate.js';
import {probeOutputPixel,locateByAzimuth} from '../migration/query.js';
import {saveBatch,openBatch,fingerprint} from '../migration/archive.js';
import {deliver} from './download.js';

// 馆方基准迁移面板：导入候选基准与旧切图单记录，求解并保存自包含整批存档。
// 记录文件为 JSON：{ newDatum, datums:[{id,levelBatch,period,datum}], orders:[{id,levelBatch,period,...}] }
async function readJSON(file){
  if(!file)throw Error('请选择记录文件。');
  return JSON.parse(await file.text());
}

export function migrationPanel({getSource}){
  const state={input:null,solution:null,migration:null};

  async function loadRecords(file){
    const payload=await readJSON(file);
    if(!Array.isArray(payload.datums)||!Array.isArray(payload.orders)||!payload.newDatum)
      throw Error('记录需包含 newDatum、datums 与 orders。');
    const datums=payload.datums.map(d=>({...d,datum:restoreDatum(d.datum)}));
    const newDatum=restoreDatum(payload.newDatum);
    const tolerance=payload.tolerance??{outputTolerancePx:2,sourceTolerancePx:2,
      outputWidth:Math.max(...payload.orders.map(o=>o.width)),
      sourceWidth:getSource()?.width??4096};
    state.input={datums,newDatum,orders:payload.orders,tolerance};
    return {datumCount:datums.length,orderCount:payload.orders.length};
  }

  function run(){
    if(!state.input)throw Error('请先导入馆方基准与旧单记录。');
    const {datums,orders,tolerance}=state.input;
    state.solution=solveMigration({orders,datums},tolerance);
    state.migration=migrateBatch(state.solution,state.input.newDatum,orders);
    return state.solution.results.map(r=>({orderId:r.orderId,status:r.status,
      datumId:r.datumId,equivalentIds:r.equivalentIds,
      ordinaryHits:r.ordinaryHits,ordinaryTotal:r.ordinaryTotal,reason:r.reason,
      divergent:r.divergent}));
  }

  async function save(){
    if(!state.migration)throw Error('请先执行迁移求解。');
    const source=getSource();
    if(!source)throw Error('缺少源图。');
    state.migration.source={width:source.width,height:source.height,fingerprint:await fingerprint(source)};
    // 内嵌源图，保证换一台没有旧档案的机器也能独立重开整批。
    const text=await saveBatch(state.migration,source,{embedSource:true});
    deliver(new Blob([text],{type:'application/json'}),'dome-migration-batch.json');
  }

  // 馆员在任一已迁移成片上点查：返回新基准方位与源图像素；也可只按方位找回像素。
  function probe(orderId,x,y){
    const rec=state.migration?.orders.find(o=>o.orderId===orderId&&o.status==='resolved');
    if(!rec)throw Error('该单未确定，不能按新基准点查。');
    const frozen={...rec.frozen,width:rec.frame.width,height:rec.frame.height};
    return probeOutputPixel(state.input.newDatum,frozen,x,y,getSource());
  }
  function byAzimuth(orderId,azimuthDeg,elevationDeg){
    const rec=state.migration?.orders.find(o=>o.orderId===orderId&&o.status==='resolved');
    if(!rec)throw Error('该单未确定，不能按方位反查。');
    const frozen={...rec.frozen,width:rec.frame.width,height:rec.frame.height};
    return locateByAzimuth(state.input.newDatum,frozen,azimuthDeg,
      Number.isFinite(elevationDeg)?{elevationDeg}:{});
  }
  function recut(orderId){
    const rec=state.migration?.orders.find(o=>o.orderId===orderId&&o.status==='resolved');
    if(!rec)throw Error('该单未确定，保留原件，不进行复切。');
    const frozen={...rec.frozen,width:rec.frame.width,height:rec.frame.height};
    return {image:reprojectFrozen(getSource(),frozen,rec.sampling),newReadings:rec.newReadings};
  }
  // 在无旧档案的机器上重开整批：校验源图指纹，拒绝同尺寸不同内容的误复切。
  async function reopen(file,source){
    const reopened=await openBatch(await file.text(),source??undefined);
    state.migration=reopened.batch;
    state.input={newDatum:restoreDatum(reopened.batch.newDatum)};
    return reopened.batch.orders.map(o=>({orderId:o.orderId,status:o.status}));
  }
  return {loadRecords,run,save,probe,byAzimuth,recut,reopen,state};
}
