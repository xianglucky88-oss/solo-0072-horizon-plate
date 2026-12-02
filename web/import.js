import {raster} from '../projection/raster.js';
export async function importImage(file){
  if(!file||file.size>18000000||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('请选择 18 MB 以内的 PNG、JPEG 或 WebP。');
  const bitmap=await createImageBitmap(file);
  try{
    if(bitmap.width!==bitmap.height*2||bitmap.width>4096||bitmap.width<32)throw Error('全景图需为 2:1，宽 32–4096 像素。');
    const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
    const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);
    return raster(canvas.width,canvas.height,ctx.getImageData(0,0,canvas.width,canvas.height).data);
  }finally{bitmap.close();}
}
