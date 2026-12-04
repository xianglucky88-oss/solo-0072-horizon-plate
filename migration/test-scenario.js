import {unit} from '../projection/vector.js';
import {toRay} from '../projection/sphere.js';
import {raster} from '../projection/raster.js';
import {datumFromZero} from './datum.js';
import {freezeCamera} from './frozen.js';
import {predictSourceUV,predictOutputPixel} from './landmark.js';

// 构造一张可辨识的合成源图：经度带颜色不同，接缝两侧纹素相邻，供跨缝取景核对。
export function syntheticSource(width=512,height=256){
  const data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const u=(x+.5)/width,v=(y+.5)/height;
    const band=Math.floor(u*32);
    const r=(band*37)%256,g=(v*255)|0,b=(band*91+123)%256;
    data.set([r,g,b,255],4*(y*width+x));
  }
  return raster(width,height,data);
}

// 用给定基准与旧控件参数（无横滚）生成一张“已批准”的冻结相机。
export function approvedFrozen(datum,spec){
  const {yaw,pitch,fov,width,height}=spec;
  const a=yaw*Math.PI/180,b=pitch*Math.PI/180;
  const coords={
    forward:[Math.sin(a)*Math.cos(b),Math.sin(b),Math.cos(a)*Math.cos(b)],
    right:[Math.cos(a),0,-Math.sin(a)],
    up:[-Math.sin(a)*Math.sin(b),Math.cos(b),-Math.cos(a)*Math.sin(b)],
  };
  const {forward,right,up}=Object.fromEntries(Object.entries(coords)
    .map(([k,v])=>[k,[0,1,2].map(i=>datum.east[i]*v[0]+datum.up[i]*v[1]+datum.forward[i]*v[2])]));
  return freezeCamera({forward,right,up,tan:Math.tan(fov*Math.PI/360),width,height});
}

// 完整迁移场景：
//   两个校平批，每批馆方留存两个“可能启用”的校平天顶；
//   一个跨校平批的制作时段，留存两个可能的零方位记录；
//   新基准改用另一套天顶与零方位。
// 含：仅中心锚单（两套旧基准并存）、加同批角落标记后唯一的单、跨缝倾斜单、
//     确认地标错误而无法确定、继续保留原件的单。
export function buildScenario(){
  const source=syntheticSource();
  // 校平批 L1 的两个候选 up（真实启用 upA1）。
  const upA1=unit([.22,1,.14]);
  const upA2=unit([-.2,1,.31]);
  // 校平批 L2 的两个候选 up（真实启用 upB1）。
  const upB1=unit([.12,1,-.18]);
  const upB2=unit([-.27,1,.08]);
  // 制作时段 P1 的两个候选零方位；zA 指向接缝附近（lon≈±180°），制造跨缝取景。
  const zA=toRay(.985,.5);
  const zB=toRay(.31,.5);
  // 馆方新基准。
  const newUp=unit([.05,1,-.14]);
  const newZero=toRay(.12,.5);
  const newDatum=datumFromZero(newUp,newZero);

  // 2 校平批 × 2 零方位 = 每批 4 个候选基准（up 由批次候选另见 levelBatches）。
  const datums=[
    {id:'L1-A-zA',levelBatch:'L1',period:'P1',up:upA1,datum:datumFromZero(upA1,zA)},
    {id:'L1-A-zB',levelBatch:'L1',period:'P1',up:upA1,datum:datumFromZero(upA1,zB)},
    {id:'L1-B-zA',levelBatch:'L1',period:'P1',up:upA2,datum:datumFromZero(upA2,zA)},
    {id:'L1-B-zB',levelBatch:'L1',period:'P1',up:upA2,datum:datumFromZero(upA2,zB)},
    {id:'L2-A-zA',levelBatch:'L2',period:'P1',up:upB1,datum:datumFromZero(upB1,zA)},
    {id:'L2-A-zB',levelBatch:'L2',period:'P1',up:upB1,datum:datumFromZero(upB1,zB)},
    {id:'L2-B-zA',levelBatch:'L2',period:'P1',up:upB2,datum:datumFromZero(upB2,zA)},
    {id:'L2-B-zB',levelBatch:'L2',period:'P1',up:upB2,datum:datumFromZero(upB2,zB)},
  ];

  // 单 1：只有中心锚 → 同批多套旧基准都能解释（两套旧基准并存）。
  const order1Spec={yaw:24,pitch:6,fov:78,width:120,height:80};
  const frozen1=approvedFrozen(datums[0].datum,order1Spec);
  const centerUV1=predictSourceUV(frozen1,59.5,39.5);
  const cornerXY1=[[0,0],[119,0],[0,79],[119,79]];
  const cornerUV1=cornerXY1.map(([x,y])=>predictSourceUV(frozen1,x,y));

  // 单 2：朝向零方位（接缝方向），画面横跨 u=0/1 且带俯仰倾斜；同批角落标记使校平基准唯一。
  const order2Spec={yaw:2,pitch:-9,fov:100,width:140,height:70};
  const frozen2=approvedFrozen(datums[4].datum,order2Spec);
  const centerUV2=predictSourceUV(frozen2,69.5,34.5);
  const cornerXY2=[[0,0],[139,0],[0,69],[139,69]];
  const cornerUV2=cornerXY2.map(([x,y])=>predictSourceUV(frozen2,x,y));

  // 单 3：第二个确认地标源位置被标错，任何基准下确认核对都无法通过 → 继续保留原件。
  const order3Spec={yaw:40,pitch:0,fov:60,width:90,height:60};
  const frozen3=approvedFrozen(datums[1].datum,order3Spec);
  const centerUV3=predictSourceUV(frozen3,44.5,29.5);
  const confirmUV3=predictSourceUV(frozen3,80,12);
  const wrongConfirm=[(confirmUV3[0]+.37)%1,Math.min(.98,confirmUV3[1]+.18)];

  const tolerance={outputTolerancePx:10,sourceTolerancePx:10,
    outputWidth:140,sourceWidth:source.width};

  return {source,upA1,upA2,upB1,upB2,zA,zB,newUp,newZero,newDatum,datums,
    levelBatches:[{id:'L1',upOptions:[upA1,upA2]},{id:'L2',upOptions:[upB1,upB2]}],
    periods:[{id:'P1',zeroOptions:[zA,zB]}],
    orders:[
      {id:'sheet-1',levelBatch:'L1',period:'P1',width:120,height:80,fov:order1Spec.fov,sampling:'bilinear',
        landmarks:[{role:'center',kind:'forward',name:'中心锚',x:59.5,y:39.5,sourceUV:centerUV1}]},
      {id:'sheet-1-corners',levelBatch:'L1',period:'P1',width:120,height:80,fov:order1Spec.fov,sampling:'bilinear',
        landmarks:[
          {role:'center',kind:'forward',name:'中心锚',x:59.5,y:39.5,sourceUV:centerUV1},
          ...cornerUV1.map((sourceUV,i)=>({role:'ordinary',kind:'forward',name:`角落${i+1}`,
            x:cornerXY1[i][0],y:cornerXY1[i][1],sourceUV}))]},
      {id:'sheet-2',levelBatch:'L2',period:'P1',width:140,height:70,fov:order2Spec.fov,sampling:'nearest',
        landmarks:[
          {role:'center',kind:'forward',name:'中心锚',x:69.5,y:34.5,sourceUV:centerUV2},
          ...cornerUV2.map((sourceUV,i)=>({role:'ordinary',kind:'forward',name:`跨缝角落${i+1}`,
            x:cornerXY2[i][0],y:cornerXY2[i][1],sourceUV}))]},
      {id:'sheet-3',levelBatch:'L1',period:'P1',width:90,height:60,fov:order3Spec.fov,sampling:'bilinear',
        landmarks:[
          {role:'center',kind:'forward',name:'中心锚',x:44.5,y:29.5,sourceUV:centerUV3},
          {role:'center',kind:'forward',name:'错误确认地标',x:80,y:12,sourceUV:wrongConfirm}]} ,
    ],
    tolerance,
    expected:{frozen1,frozen2,frozen3,cornerUV1,cornerUV2,centerUV1,centerUV2,
      correctDatumL1:'L1-A-zA',correctDatumL2:'L2-A-zA'}};
}
