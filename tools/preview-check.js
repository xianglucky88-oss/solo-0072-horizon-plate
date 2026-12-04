import assert from 'node:assert/strict';
import {createPlan} from '../projection/plan.js';
import {demo,demoAnchors,demoUp} from '../projection/demo.js';
import {project} from '../projection/project.js';
import {describe} from '../projection/describe.js';
import {exportPlan} from '../projection/export-plan.js';
import {bilinear} from '../projection/bilinear.js';
import {cubeDemo} from '../projection/cube-demo.js';
import {solveOrientations} from '../projection/cube-orient.js';
import {cubeRaster} from '../projection/cube-raster.js';
import {cubeLocate,cubeNearest,cubeBilinear} from '../projection/cube-sample.js';
import {faceOf} from '../projection/cube-faces.js';
const settings={yaw:0,pitch:0,fov:84,width:65,height:33};
function sample(source,ray,method){
  const out=new Uint8ClampedArray(4);
  (method==='nearest'?cubeNearest:cubeBilinear)(source,ray,out,0);
  return [...out];
}
const scenarios={
  level(){const plan=createPlan(settings,demoAnchors);assert(plan.frame.up.every((n,i)=>Math.abs(n-demoUp[i])<1e-9));assert.throws(()=>createPlan(settings,[demoAnchors[0],demoAnchors[0]]));},
  reproject(){const img=project(demo(),createPlan(settings,demoAnchors));assert.equal(img.pixels.length,65*33*4);assert(img.pixels.filter((_,i)=>i%4===3).every(a=>a===255));},
  seam(){const source={width:2,height:1,data:new Uint8ClampedArray([10,20,30,255,200,150,45,0])}, out=new Uint8ClampedArray(4);bilinear(source,0,.5,out,0);assert.deepEqual([...out],[10,20,30,128]);},
  probe(){const plan=createPlan({...settings,yaw:90,pitch:30},null),d=describe(plan,demo(),32,16);assert(Math.abs(d.longitude-90)<1e-9 && Math.abs(d.latitude-30)<1e-9);},
  export(){const source=demo(),plan=createPlan(settings,demoAnchors,'nearest');const manifest=JSON.parse(exportPlan(plan,source));assert.equal(manifest.projection,'rectilinear');assert.equal(manifest.source.kind,'equirect');assert.deepEqual(manifest.view,settings);assert.equal(manifest.sampling,'nearest');},
  'cube-orient'(){
    const fixture=cubeDemo();
    assert.deepEqual(solveOrientations({frontUp:fixture.frontUp,clues:fixture.clues}),fixture.rotations);
    const flipped={...fixture.clues[0],order:fixture.clues[0].order==='same'?'reversed':'same'};
    assert.throws(()=>solveOrientations({frontUp:'top',clues:[flipped]}),/镜像/);
    assert.throws(()=>solveOrientations({frontUp:'top',explicit:{up:{edge:'top',to:'front'}},clues:fixture.clues}),/矛盾/);
    assert.throws(()=>solveOrientations({frontUp:'top'}),/唯一朝向/);
    assert.throws(()=>solveOrientations({frontUp:'top',clues:[{a:{face:'front',edge:'top'},b:{face:'front',edge:'top'},order:'same'}]}),/无效/);
  },
  'cube-seam'(){
    const fixture=cubeDemo(),source=cubeRaster(fixture.faces,fixture.rotations);
    assert.equal(faceOf([1,0,1]),'front');
    assert.equal(faceOf([1,1,0]),'right');
    assert.equal(faceOf([1,1,1]),'front');
    assert.equal(faceOf([-1,1,1]),'front');
    assert.equal(faceOf([-1,-1,-1]),'back');
    assert.equal(faceOf([0,-1,-1]),'back');
    assert.equal(faceOf([0,1,-1]),'back');
    for(const [a,b] of [
      [[1,.3,1],[1,.3,1-1e-6]],      // 前↔右 公共边
      [[0,1,1],[0,1,1-1e-6]],        // 前↔上 公共边
      [[-.5,-1,1],[-.5,-1,1-1e-6]],  // 前↔下 公共边
    ]){
      const before=sample(source,a,'bilinear'),after=sample(source,b,'bilinear');
      assert(before.every((v,i)=>Math.abs(v-after[i])<=1),`跨面不连续：${before} vs ${after}`);
    }
    const corner=sample(source,[1,1,1],'bilinear');
    assert.deepEqual(sample(source,[2,2,2],'bilinear'),corner);
    assert.deepEqual(sample(source,[1e3,1e3,1e3],'bilinear'),corner);
    assert.deepEqual(sample(source,[1,1,1],'nearest'),sample(source,[5,5,5],'nearest'));
  },
  'cube-probe'(){
    const fixture=cubeDemo(),source=cubeRaster(fixture.faces,fixture.rotations),size=fixture.size;
    const plan=createPlan({yaw:0,pitch:0,fov:90,width:64,height:64},null,'nearest');
    const center=describe(plan,source,32,32);
    assert.equal(center.face,'front');
    assert.equal(center.column,size/2);assert.equal(center.row,size/2);
    const corner=describe(plan,source,0,0);
    assert.equal(corner.face,'front');assert.equal(corner.column,0);assert.equal(corner.row,0);
    const half=1-1/size;
    assert.deepEqual(cubeLocate(source,[-1,half,-half]),{face:'left',column:size-1,row:size-1});
    assert.deepEqual(cubeLocate(source,[half,half,1]),{face:'front',column:size-1,row:0});
    assert.deepEqual(cubeLocate(source,[1,half,half]),{face:'right',column:0,row:size-1});
    const img=project(source,plan);
    assert(img.pixels.filter((_,i)=>i%4===3).every(a=>a===255));
  },
  'cube-export'(){
    const fixture=cubeDemo(),source=cubeRaster(fixture.faces,fixture.rotations);
    const manifest=JSON.parse(exportPlan(createPlan(settings,null,'bilinear'),source));
    assert.equal(manifest.source.kind,'cube');
    assert.equal(manifest.source.size,fixture.size);
    assert.equal(manifest.source.faces.back.rotation,90);
    assert.equal(manifest.source.faces.right.rotation,270);
    assert.equal(manifest.source.faces.front.rotation,0);
    for(const face of Object.values(manifest.source.faces))assert.match(face.digest,/^[0-9a-f]{8}$/);
    assert.equal(manifest.anchors,null);
  },
};
const keys=process.argv[2]?[process.argv[2]]:Object.keys(scenarios);
for(const key of keys){
  if(!Object.hasOwn(scenarios,key))throw Error(`未知的操作检查 ${key}`);
  scenarios[key]();
  console.log(`${key} 通过`);
}
