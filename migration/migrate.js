import {toUV} from '../projection/sphere.js';
import {bilinear} from '../projection/bilinear.js';
import {nearest} from '../projection/nearest.js';
import {readingsInDatum,frozenRay} from './frozen.js';

// 按冻结相机复切：源图内容、画幅、取样方式、像素定位全部沿用原批准结果。
export function reprojectFrozen(source,frozen,sampling){
  if(sampling!=='nearest'&&sampling!=='bilinear')throw Error('采样方式无效。');
  const {width,height}=frozen;
  const pixels=new Uint8ClampedArray(width*height*4);
  const sample=sampling==='nearest'?nearest:bilinear;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const [u,v]=toUV(frozenRay(frozen,x,y));
    sample(source,u,v,pixels,4*(y*width+x));
  }
  return {width,height,pixels};
}

// 把求解结果落成迁移记录；未确定的单继续保留原件，不做改写。
export function migrateBatch(solution,newDatum,orders,{source,sourceFingerprint}={}){
  const migrated=[];
  for(const result of solution.results){
    const order=orders.find(o=>o.id===result.orderId);
    if(result.status!=='resolved'){
      migrated.push({orderId:order.id,status:result.status,reason:result.reason,
        preserved:serializeOrder(order)});
      continue;
    }
    const readings=readingsInDatum(newDatum,result.frozen);
    migrated.push({orderId:order.id,status:'resolved',
      oldDatumId:result.datumId,
      sampling:order.sampling??'bilinear',
      frame:{width:result.frozen.width,height:result.frozen.height},
      frozen:{forward:result.frozen.forward,right:result.frozen.right,up:result.frozen.up,tan:result.frozen.tan},
      newReadings:readings,
      landmarkScore:{hits:result.ordinaryHits,total:result.ordinaryTotal,
        mismatches:(result.ordinaryMismatches||[]).map(m=>({name:m.name}))}});
  }
  return {version:2,kind:'dome-migration',
    source:source?{width:source.width,height:source.height,fingerprint:sourceFingerprint}:undefined,
    newDatum:{east:newDatum.east,up:newDatum.up,forward:newDatum.forward},
    orders:migrated};
}

function serializeOrder(order){
  return JSON.parse(JSON.stringify(order));
}

// 校验两张成片逐像素一致（迁移复切必须还原原批准画面）。
export function identicalPixels(a,b){
  if(a.width!==b.width||a.height!==b.height||a.pixels.length!==b.pixels.length)return false;
  for(let i=0;i<a.pixels.length;i++)if(a.pixels[i]!==b.pixels[i])return false;
  return true;
}
export function maxPixelDelta(a,b){
  let m=0;
  for(let i=0;i<a.pixels.length;i++)m=Math.max(m,Math.abs(a.pixels[i]-b.pixels[i]));
  return m;
}
