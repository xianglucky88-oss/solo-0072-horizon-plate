// 源图像素的轻量摘要，供取景记录区分源图。
export function digest(data){
  let hash=0x811c9dc5;
  for(let i=0;i<data.length;i++){hash^=data[i];hash=Math.imul(hash,0x01000193)>>>0;}
  return hash.toString(16).padStart(8,'0');
}
