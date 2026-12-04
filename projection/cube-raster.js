import {FACES,FRAMES,FACE_LABEL,rotateFrame} from './cube-faces.js';
// 六张同尺寸方形原图加上各面最终采用的朝向，组成可取景的环境贴图源。
export function cubeRaster(faces,rotations){
  for(const face of FACES){
    const image=faces[face];
    if(!image)throw Error(`还缺少${FACE_LABEL[face]}面的图像。`);
    if(!Number.isInteger(image.width)||image.width!==image.height||image.width<16||image.width>2048)
      throw Error(`${FACE_LABEL[face]}面需为 16–2048 像素的方形图。`);
    if(!(image.data instanceof Uint8ClampedArray)||image.data.length!==image.width*image.height*4)
      throw Error(`${FACE_LABEL[face]}面的像素数据无效。`);
    if(!Number.isInteger(rotations?.[face])||rotations[face]<0||rotations[face]>3)
      throw Error(`${FACE_LABEL[face]}面的朝向未确定。`);
  }
  const size=faces.front.width;
  if(!FACES.every(face=>faces[face].width===size))throw Error('六张原图需为同尺寸方形。');
  return {kind:'cube',size,faces:{...faces},rotations:{...rotations},
    frames:Object.fromEntries(FACES.map(face=>[face,rotateFrame(FRAMES[face],rotations[face])]))};
}
