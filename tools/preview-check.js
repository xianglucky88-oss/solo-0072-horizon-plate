import assert from 'node:assert/strict';
import {createPlan} from '../projection/plan.js';
import {demo,demoAnchors,demoUp} from '../projection/demo.js';
import {project} from '../projection/project.js';
import {describe} from '../projection/describe.js';
import {exportPlan} from '../projection/export-plan.js';
import {bilinear} from '../projection/bilinear.js';
import {footprint} from '../projection/footprint.js';
import {addMark,removeMark,resolve,handoff} from '../projection/landmarks.js';
import {readPlan} from '../projection/read-plan.js';
import {locate,inside} from '../projection/frame.js';
import {lookup} from '../projection/lookup.js';

const settings={yaw:0,pitch:0,fov:84,width:65,height:33};
const source={width:360,height:180};
const view=(extra={})=>createPlan({...settings,...extra},null);

const scenarios={
  level(){const plan=createPlan(settings,demoAnchors);assert(plan.frame.up.every((n,i)=>Math.abs(n-demoUp[i])<1e-9));assert.throws(()=>createPlan(settings,[demoAnchors[0],demoAnchors[0]]));},
  reproject(){const img=project(demo(),createPlan(settings,demoAnchors));assert.equal(img.pixels.length,65*33*4);assert(img.pixels.filter((_,i)=>i%4===3).every(a=>a===255));},
  seam(){const source={width:2,height:1,data:new Uint8ClampedArray([10,20,30,255,200,150,45,0])}, out=new Uint8ClampedArray(4);bilinear(source,0,.5,out,0);assert.deepEqual([...out],[10,20,30,128]);},
  probe(){const plan=createPlan({...settings,yaw:90,pitch:30},null),d=describe(plan,demo(),32,16);assert(Math.abs(d.longitude-90)<1e-9 && Math.abs(d.latitude-30)<1e-9);},

  // 覆盖边线跟随实际透视画面，跨接缝分段，不横跨整张源图；含斜向天顶的宽画幅。
  cover(){
    const cases=[
      ['正对',{}],
      ['跨缝',{yaw:180,fov:120,width:96,height:64}],
      ['大视角',{yaw:0,fov:110,width:96,height:64}],
      ['斜向天顶',{yaw:18,pitch:74,fov:110,width:96,height:64}],
      ['大俯仰',{yaw:200,pitch:60,fov:100,width:80,height:60}],
    ];
    for(const [name,extra] of cases){
      const plan=view(extra), {segments}=footprint(plan,source.width,source.height);
      assert(segments.length,`${name} 没有覆盖边线`);
      for(const seg of segments){
        assert(seg.every(p=>p.x>=0&&p.x<=source.width&&p.y>=0&&p.y<=source.height),'边线越出源图');
        const span=Math.max(...seg.slice(1).map((q,i)=>Math.hypot(q.x-seg[i].x,q.y-seg[i].y)));
        assert(span<source.width/2,`${name} 的边线一步跨了 ${span} 像素，疑似横连整张源图`);
      }
      if(name==='跨缝')assert(segments.length>=6,'跨接缝的覆盖边线应在接缝处断开');
    }
  },

  // 边界算画内；画内像素的落点与成像一致；镜头背后与画外区分。
  boundary(){
    const plan=view({width:64,height:32});
    assert(inside(plan.cam,-.5,-.5)&&inside(plan.cam,63.5,31.5),'边线应算画内');
    assert(!inside(plan.cam,64.5,10)&&!inside(plan.cam,10,32.5),'边线之外应算画外');
    const [u,v]=lookup(plan,.5+31,.5+15);
    const where=locate(plan,source,u,v);
    assert.equal(where.state,'inside');assert(Math.abs(where.x-31.5)<1e-6&&Math.abs(where.y-15.5)<1e-6,'画内落点应有小数坐标');
    assert(locate(plan,source,u,v+0).x>=0);
    // 镜头正前方与背后
    assert.equal(locate(plan,source,.5,.5).state,'inside');
    const behind=locate(plan,source,.5,.5-0.5).state;
    assert(['behind','outside'].includes(behind),'背后方向不能判为画内');
    // 越过天顶的相邻经度落点应判为镜头背后，与侧向画外区分开。
    const overHead=locate(plan,source,1,.5-.2);
    assert.equal(overHead.state,'behind','越过天顶的地标应判为镜头背后');
    const beside=locate(plan,source,.7,.5);
    assert.equal(beside.state,'outside','右侧远处应判为画外');
    assert(beside.angle<90,'画外地标仍在镜头前方');
  },

  // 接缝两侧的同一方向落到成片同一位置。
  seamdirection(){
    // 接缝两侧：u=1 与 u=0 是同一方向，落在成片同一像素位置。
    const src=demo();
    const plan=createPlan({yaw:180,pitch:0,fov:110,width:96,height:64},demoAnchors);
    const a=locate(plan,src,1,.5), b=locate(plan,src,0,.5);
    assert.equal(a.state,'inside');assert.equal(b.state,'inside');
    assert(Math.abs(a.x-b.x)<0.5,`接缝两侧同一方向落点相差 ${Math.abs(a.x-b.x)} 像素`);
    assert(Math.abs(a.angle-b.angle)<0.01,'接缝两侧的视角应一致');
    // 同一方向跨接缝的等价表示（u=0.999、u=-0.001、u=1.999）归一到同一源图方位。
    for(const u of [-0.001,1.999])assert(Math.abs(addMark([],u,.5)[0].u-addMark([],.999,.5)[0].u)<1e-9,'等价经缝方向应归一到同一位置');
    // 接缝两侧的表示在交接记录里经纬度、源列与落点都一致。
    const seamPlan=createPlan({...settings,yaw:180,fov:110,width:96,height:64},demoAnchors);
    const h=handoff([{id:1,u:1,v:.5},{id:2,u:0,v:.5}],demo(),seamPlan);
    assert.equal(h[0].state,'inside');assert.equal(h[1].state,'inside','接缝两侧同一方向应画内');
    assert.equal(h[0].column,h[1].column,'等价经缝的地标应落在同一源列');
    assert.equal(h[0].longitude,h[1].longitude,'等价经缝的地标应有同一经度');
    assert(Math.abs(h[0].x-h[1].x)<1e-3,'等价经缝的地标应落在同一成片位置');
  },

  // 地标编号稳定：排序不改编号、删除不复用、移出画面保留并写明原因。
  ledger(){
    let marks=addMark(addMark([],.5,.5),.25,.5);
    marks=addMark(marks,.75,.5);
    assert.deepEqual(marks.map(m=>m.id),[1,2,3]);
    marks=removeMark(marks,2);
    assert.deepEqual(marks.map(m=>m.id),[1,3],'删除后编号不能重排');
    marks=addMark(marks,.3,.5);
    assert.deepEqual(marks.map(m=>m.id),[1,3,4],'新地标不能复用已删编号');
    const narrow=view({yaw:0,width:64,height:32});
    const shown=resolve(marks,source,narrow);
    assert.deepEqual(shown.map(m=>m.id),[1,3,4]);
    // 收窄画幅：原先刚好在边上的一枚移出，另一枚仍在画内。
    const tight=createPlan({...settings,yaw:90,fov:60},null);
    const wide=createPlan({...settings,yaw:90,fov:84},null);
    const edgeMark=addMark(marks,.86,.5), insideMark=addMark(edgeMark,.74,.5);
    const atWide=resolve(edgeMark,source,wide).find(m=>m.id===5);
    const atTight=resolve(edgeMark,source,tight).find(m=>m.id===5);
    assert.equal(atWide.state,'inside',`宽画幅下应画内：${atWide.x}`);
    assert.equal(atTight.state,'outside','收窄后边上那枚应移出');
    assert.equal(resolve(insideMark,source,tight).find(m=>m.id===6).state,'inside','另一枚应仍在画内');
    // 交接记录保留移出画面的地标及原因
    const rec=JSON.parse(exportPlan(tight,source,insideMark));
    const out=rec.marks.find(m=>m.state!=='inside');
    assert(out&&out.reason&&out.id,'移出画面的地标应保留并写明原因');
    assert.deepEqual(rec.marks.map(m=>m.id),[1,3,4,5,6],'交接记录编号不能漂移');
  },

  // 重开后能把画幅改回，使移出的地标重新落进来。
  reopen(){
    const src={width:360,height:180};
    const narrowPlan=createPlan({...settings,yaw:90,fov:60},null);
    const widePlan=createPlan({...settings,yaw:90,fov:96},null);
    const mark=addMark([],.868,.5);
    assert.equal(resolve(mark,src,narrowPlan)[0].state,'outside');
    assert.equal(resolve(mark,src,widePlan)[0].state,'inside');
    const record=exportPlan(narrowPlan,src,mark);
    const loaded=readPlan(record,src);
    assert(loaded.view&&loaded.view.fov===60,'应恢复批准取景');
    const again=createPlan({...loaded.view,fov:96},loaded.anchors,loaded.sampling);
    assert.equal(resolve(loaded.marks,src,again)[0].state,'inside','改回画幅后地标应重新落进来');
    assert.deepEqual(loaded.marks.map(m=>m.id),[1]);
  },

  // 没有地标的旧记录仍可用。
  legacy(){
    const text=JSON.stringify({version:1,projection:'rectilinear',source:{width:360,height:180},
      view:{yaw:12,pitch:5,fov:70,width:96,height:54},anchors:null,sampling:'nearest'});
    const loaded=readPlan(text,source);
    assert(loaded.view&&loaded.view.fov===70);assert.equal(loaded.sampling,'nearest');
    assert.deepEqual(loaded.marks,[]);
    const oldNoSource=JSON.stringify({version:1,view:{yaw:0,pitch:0,fov:84,width:64,height:32},anchors:null,sampling:'bilinear'});
    assert(readPlan(oldNoSource,source).view,'缺少源图尺寸的旧记录也应可用');
  },

  // 导入记录的落点与批准取景、源图地标矛盾：指出编号，且不接管取景。
  conflict(){
    const src={width:360,height:180};
    const plan=createPlan({...settings,yaw:0,width:64,height:32},null);
    let marks=addMark([],.5,.5);marks=addMark(marks,.5,.45);
    const record=exportPlan(plan,src,marks);
    const tampered=JSON.parse(record);
    tampered.marks[1].x+=4;tampered.marks[1].y+=2;
    const loaded=readPlan(JSON.stringify(tampered),src);
    assert(loaded.view===null,'矛盾的记录不能接管取景');
    assert(loaded.conflicts.some(c=>c.id===2),'矛盾应指出具体编号');
    assert(!loaded.conflicts.some(c=>c.id===1),'自洽的地标不应被点名');
    // 声称画内、实际画外
    const mis=JSON.parse(record);mis.marks[0].u=.2;mis.marks[0].state='inside';
    const second=readPlan(JSON.stringify(mis),src);
    assert(second.view===null);assert(second.conflicts.some(c=>c.id===1));
    // 标为画内却缺少落点，同样不能悄悄导入
    const missing=JSON.parse(record);delete missing.marks[0].x;
    const third=readPlan(JSON.stringify(missing),src);
    assert(third.view===null&&third.conflicts.some(c=>c.id===1),'画内地标缺少落点应报矛盾');
    // 记录里的落点互相矛盾（同一地标重复编号）
    const dup=JSON.parse(record);dup.marks[1].id=1;
    assert.throws(()=>readPlan(JSON.stringify(dup),src),/编号 1 在记录中重复/);
  },

  export(){const source=demo(),plan=createPlan(settings,demoAnchors,'nearest');const manifest=JSON.parse(exportPlan(plan,source));assert.equal(manifest.projection,'rectilinear');assert.deepEqual(manifest.view,settings);assert.equal(manifest.sampling,'nearest');assert.deepEqual(manifest.marks,[]);},
};
const keys=process.argv[2]?[process.argv[2]]:Object.keys(scenarios);
for(const key of keys){
  if(!Object.hasOwn(scenarios,key))throw Error(`未知的操作检查 ${key}`);
  scenarios[key]();
  console.log(`${key} 通过`);
}

