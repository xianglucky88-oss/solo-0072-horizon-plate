import assert from 'node:assert/strict';
import {createPlan} from '../projection/plan.js';
import {demo,demoAnchors,demoUp} from '../projection/demo.js';
import {project} from '../projection/project.js';
import {describe} from '../projection/describe.js';
import {exportPlan} from '../projection/export-plan.js';
import {bilinear} from '../projection/bilinear.js';
import {runArchiveChecks} from './archive-check.js';
const settings={yaw:0,pitch:0,fov:84,width:65,height:33};
const scenarios={
  level(){const plan=createPlan(settings,demoAnchors);assert(plan.frame.up.every((n,i)=>Math.abs(n-demoUp[i])<1e-9));assert.throws(()=>createPlan(settings,[demoAnchors[0],demoAnchors[0]]));},
  reproject(){const img=project(demo(),createPlan(settings,demoAnchors));assert.equal(img.pixels.length,65*33*4);assert(img.pixels.filter((_,i)=>i%4===3).every(a=>a===255));},
  seam(){const source={width:2,height:1,data:new Uint8ClampedArray([10,20,30,255,200,150,45,0])}, out=new Uint8ClampedArray(4);bilinear(source,0,.5,out,0);assert.deepEqual([...out],[10,20,30,128]);},
  probe(){const plan=createPlan({...settings,yaw:90,pitch:30},null),d=describe(plan,demo(),32,16);assert(Math.abs(d.longitude-90)<1e-9 && Math.abs(d.latitude-30)<1e-9);},
  export(){const source=demo(),plan=createPlan(settings,demoAnchors,'nearest');const manifest=JSON.parse(exportPlan(plan,source));assert.equal(manifest.projection,'rectilinear');assert.deepEqual(manifest.view,settings);assert.equal(manifest.sampling,'nearest');},
  async archive(){await runArchiveChecks();},
};
const keys=process.argv[2]?[process.argv[2]]:Object.keys(scenarios);
const main=async()=>{
  for(const key of keys){
    if(!Object.hasOwn(scenarios,key))throw Error(`未知的操作检查 ${key}`);
    await scenarios[key]();
    console.log(`${key} 通过`);
  }
};
main().catch(error=>{console.error(error);process.exit(1);});
