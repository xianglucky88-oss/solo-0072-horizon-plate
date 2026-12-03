import assert from 'node:assert/strict';
import {createPlan} from '../projection/plan.js';
import {demo,demoAnchors,demoUp} from '../projection/demo.js';
import {project} from '../projection/project.js';
import {describe} from '../projection/describe.js';
import {exportPlan} from '../projection/export-plan.js';
import {bilinear} from '../projection/bilinear.js';
import {solveConsensus} from '../projection/consensus.js';
import {horizonV} from '../projection/horizon-line.js';
import {toUV} from '../projection/sphere.js';
import {unit,dot} from '../projection/vector.js';
import {worldFrame} from '../projection/world-frame.js';
const settings={yaw:0,pitch:0,fov:84,width:65,height:33};
const scenarios={
  level(){const plan=createPlan(settings,demoAnchors);assert(plan.frame.up.every((n,i)=>Math.abs(n-demoUp[i])<1e-9));assert.throws(()=>createPlan(settings,[demoAnchors[0],demoAnchors[0]]));},
  consensus(){
    const U=unit(demoUp),F=worldFrame(U);
    const hv=u=>[u,horizonV(U,u)];
    const vr=(phi,et,eb)=>{const p=phi*Math.PI/180,w=[0,1,2].map(i=>Math.sin(p)*F.east[i]+Math.cos(p)*F.forward[i]);const ray=e=>{const r=e*Math.PI/180;return toUV([0,1,2].map(i=>Math.cos(r)*w[i]+Math.sin(r)*U[i]));};return{top:ray(et),bottom:ray(eb)};};
    const evidence={horizons:[.12,.33,.55,.78,.93].map((u,i)=>({id:`H${i+1}`,u:hv(u)[0],v:hv(u)[1]})),
      verticals:[{id:'V1',...vr(20,25,5)},{id:'V2',...vr(140,18,-2)}]};
    const pol={horizonTolDeg:1,verticalTolDeg:2,maxDiscard:0,reliableAngleDeg:5};
    const ok=solveConsensus(evidence,pol);
    assert.equal(ok.status,'apply',ok.message);
    assert.equal(ok.adopted.length,7);
    assert(Math.abs(Math.acos(Math.max(-1,Math.min(1,dot(ok.up,U))))*180/Math.PI)<1e-2);
    const dup=solveConsensus({horizons:[...evidence.horizons,...evidence.horizons].map((h,i)=>({...h,id:`D${i}`}))},pol);
    assert.equal(dup.status,'hold');assert.equal(dup.reason,'sign-ambiguous');
    const gate=solveConsensus(evidence,{...pol,reliableAngleDeg:.05});
    assert.equal(gate.status,'hold');assert.equal(gate.reason,'spread-too-large');
    const two=solveConsensus({horizons:demoAnchors.map(([u,v],i)=>({id:`H${i+1}`,u,v}))},pol);
    assert.equal(two.status,'hold');assert.equal(two.reason,'sign-ambiguous');
  },
  reproject(){const img=project(demo(),createPlan(settings,demoAnchors));assert.equal(img.pixels.length,65*33*4);assert(img.pixels.filter((_,i)=>i%4===3).every(a=>a===255));},
  seam(){const source={width:2,height:1,data:new Uint8ClampedArray([10,20,30,255,200,150,45,0])}, out=new Uint8ClampedArray(4);bilinear(source,0,.5,out,0);assert.deepEqual([...out],[10,20,30,128]);},
  probe(){const plan=createPlan({...settings,yaw:90,pitch:30},null),d=describe(plan,demo(),32,16);assert(Math.abs(d.longitude-90)<1e-9 && Math.abs(d.latitude-30)<1e-9);},
  export(){const source=demo(),plan=createPlan(settings,demoAnchors,'nearest');const manifest=JSON.parse(exportPlan(plan,source));assert.equal(manifest.projection,'rectilinear');assert.deepEqual(manifest.view,settings);assert.equal(manifest.sampling,'nearest');},
};
const keys=process.argv[2]?[process.argv[2]]:Object.keys(scenarios);
for(const key of keys){
  if(!Object.hasOwn(scenarios,key))throw Error(`未知的操作检查 ${key}`);
  scenarios[key]();
  console.log(`${key} 通过`);
}
