import {FACES,FRAMES,EDGES,FACE_LABEL,EDGE_LABEL,DIRECTIONS,rotateFrame,edgeLocation,edgeDirection,sameVector,neg} from './cube-faces.js';
const side=edge=>`${FACE_LABEL[edge.face]??edge.face}面${EDGE_LABEL[edge.edge]??edge.edge}边`;
function rotationForEdge(face,edge,to){
  const normal=FRAMES[face].n,target=DIRECTIONS[to];
  if(!target)throw Error(`未知的朝向 ${to}。`);
  if(sameVector(normal,target)||sameVector(normal,neg(target)))throw Error(`${FACE_LABEL[face]}面的边无法朝向${FACE_LABEL[to]}方。`);
  for(let k=0;k<4;k++)if(sameVector(edgeLocation(rotateFrame(FRAMES[face],k),edge),target))return k;
  throw Error('无法确定朝向。');
}
function checkClue(clue,ka,kb){
  const fa=rotateFrame(FRAMES[clue.a.face],ka),fb=rotateFrame(FRAMES[clue.b.face],kb);
  if(!sameVector(edgeLocation(fa,clue.a.edge),FRAMES[clue.b.face].n)||!sameVector(edgeLocation(fb,clue.b.edge),FRAMES[clue.a.face].n))
    throw Error(`线索矛盾：在已确定的朝向里，${side(clue.a)}不与${side(clue.b)}相接。`);
  const da=edgeDirection(fa,clue.a.edge),db=edgeDirection(fb,clue.b.edge);
  if(clue.order==='same'?!sameVector(da,db):!sameVector(da,neg(db)))
    throw Error(`线索要求镜像关系：${side(clue.a)}与${side(clue.b)}的端点顺序无法通过旋转满足，请补正。`);
}
// 由已知面推出另一面：边位置唯一确定一个直角旋转，端点顺序只检验是否镜像。
function solveFrom(clue,knownKey,kKnown){
  const known=clue[knownKey],other=clue[knownKey==='a'?'b':'a'];
  const fk=rotateFrame(FRAMES[known.face],kKnown);
  if(!sameVector(edgeLocation(fk,known.edge),FRAMES[other.face].n))
    throw Error(`线索矛盾：在已确定的朝向里，${side(known)}不与${FACE_LABEL[other.face]}面相接。`);
  const need=clue.order==='same'?edgeDirection(fk,known.edge):neg(edgeDirection(fk,known.edge));
  for(let k=0;k<4;k++){
    const fo=rotateFrame(FRAMES[other.face],k);
    if(sameVector(edgeLocation(fo,other.edge),FRAMES[known.face].n)){
      if(!sameVector(edgeDirection(fo,other.edge),need))
        throw Error(`线索要求镜像关系：${side(other)}与${side(known)}的端点顺序无法通过旋转满足，请补正。`);
      return k;
    }
  }
  throw Error('无法确定朝向。');
}
function validClue(clue){
  return clue&&FACES.includes(clue.a?.face)&&FACES.includes(clue.b?.face)&&clue.a.face!==clue.b.face&&
    EDGES.includes(clue.a.edge)&&EDGES.includes(clue.b.edge)&&['same','reversed'].includes(clue.order);
}
// 由前面朝上方向、各面显式朝向与相接线索解出每面交付图的顺时针直角数。
// 只有所有线索能确定唯一朝向时才返回；镜像关系、矛盾线索、多个可能朝向都抛出提示。
export function solveOrientations({frontUp='top',explicit={},clues=[]}={}){
  if(!EDGES.includes(frontUp))throw Error('前面的朝上方向需为上、右、下、左之一。');
  const rotations={front:rotationForEdge('front',frontUp,'up')};
  for(const face of FACES){
    const spec=explicit[face];
    if(!spec)continue;
    if(face==='front'){
      if(rotationForEdge('front',spec.edge,spec.to)!==rotations.front)throw Error('前面的朝向指定与其朝上方向矛盾。');
      continue;
    }
    rotations[face]=rotationForEdge(face,spec.edge,spec.to);
  }
  const queue=clues.map((clue,i)=>({...clue,index:i}));
  for(const clue of queue)if(!validClue(clue))throw Error(`第 ${clue.index+1} 条线索无效：需为两个不同面各选一条原图边并给出端点顺序。`);
  let progress=true;
  while(progress){
    progress=false;
    for(const clue of queue){
      if(clue.done)continue;
      const ka=rotations[clue.a.face],kb=rotations[clue.b.face];
      if(ka!=null&&kb!=null){checkClue(clue,ka,kb);clue.done=progress=true;}
      else if(ka!=null){rotations[clue.b.face]=solveFrom(clue,'a',ka);clue.done=progress=true;}
      else if(kb!=null){rotations[clue.a.face]=solveFrom(clue,'b',kb);clue.done=progress=true;}
    }
  }
  const missing=FACES.filter(face=>rotations[face]==null);
  if(missing.length)throw Error(`现有线索无法确定唯一朝向：${missing.map(face=>FACE_LABEL[face]+'面').join('、')}存在多个可能朝向，请补充线索或直接指定朝向。`);
  return rotations;
}
