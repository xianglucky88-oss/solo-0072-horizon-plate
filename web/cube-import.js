export async function importFace(file,label){
  if(!file||file.size>18000000||file.type!=='image/png')throw Error(`${label}面需为 18 MB 以内的 PNG。`);
  const bitmap=await createImageBitmap(file);
  try{
    if(bitmap.width!==bitmap.height||bitmap.width<16||bitmap.width>2048)throw Error(`${label}面需为 16–2048 像素的方形图。`);
    const canvas=document.createElement('canvas');canvas.width=canvas.height=bitmap.width;
    const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);
    return {width:bitmap.width,height:bitmap.height,data:ctx.getImageData(0,0,bitmap.width,bitmap.height).data};
  }finally{bitmap.close();}
}
