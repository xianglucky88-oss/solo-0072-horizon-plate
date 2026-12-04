import {FACES,FRAMES,rotateFrame,edgeLocation,edgeDirection,sameVector} from './cube-faces.js';
const SIZE=96;
// 交付图相对规范朝向的顺时针直角数；示例故意打乱其中几面。
const ROTATIONS={front:0,back:1,left:2,right:3,up:1,down:2};
const COLORS={front:[214,80,64],back:[64,158,150],left:[84,110,196],right:[224,150,60],up:[96,170,84],down:[150,96,176]};
function canonical(face){
  const data=new Uint8ClampedArray(SIZE*SIZE*4),[red,green,blue]=COLORS[face];
  for(let row=0;row<SIZE;row++)for(let column=0;column<SIZE;column++){
    const index=4*(row*SIZE+column),shade=column/SIZE*.3;
    let color=[red*(1-shade),green*(1-shade),blue*(1-shade)];
    if(row<SIZE/8)color=color.map(channel=>channel*.6+102);      // 规范上边缘亮带
    if(column<SIZE/8)color=color.map(channel=>channel*.6);       // 规范左边缘暗带
    if(row<SIZE/8&&column<SIZE/8)color=[247,219,151];            // 规范左上角标记
    data.set([...color,255],index);
  }
  return {width:SIZE,height:SIZE,data};
}
function clockwise(image){
  const data=new Uint8ClampedArray(image.data.length),size=image.width;
  for(let row=0;row<size;row++)for(let column=0;column<size;column++)
    data.set(image.data.subarray(4*((size-1-column)*size+row),4*((size-1-column)*size+row)+4),4*(row*size+column));
  return {width:size,height:size,data};
}
function delivered(face){
  let image=canonical(face);
  for(let k=0;k<ROTATIONS[face];k++)image=clockwise(image);
  return image;
}
// 由已知朝向生成一条有效线索：找出两面各自朝向对方原图边，并给出端点顺序。
function clueBetween(a,b){
  const fa=rotateFrame(FRAMES[a],ROTATIONS[a]),fb=rotateFrame(FRAMES[b],ROTATIONS[b]);
  const edgeA=['top','right','bottom','left'].find(edge=>sameVector(edgeLocation(fa,edge),FRAMES[b].n));
  const edgeB=['top','right','bottom','left'].find(edge=>sameVector(edgeLocation(fb,edge),FRAMES[a].n));
  return {a:{face:a,edge:edgeA},b:{face:b,edge:edgeB},
    order:sameVector(edgeDirection(fa,edgeA),edgeDirection(fb,edgeB))?'same':'reversed'};
}
export function cubeDemo(){
  return {size:SIZE,rotations:{...ROTATIONS},frontUp:'top',
    faces:Object.fromEntries(FACES.map(face=>[face,delivered(face)])),
    clues:[['front','right'],['front','left'],['front','up'],['front','down'],['right','back']].map(([a,b])=>clueBetween(a,b))};
}
