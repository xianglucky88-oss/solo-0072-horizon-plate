export function anchorPair(points){
  if(!Array.isArray(points)||points.length!==2||points.some(p=>!Array.isArray(p)||p.length!==2||p.some(n=>!Number.isFinite(n)||n<0||n>1)))
    throw Error('校平需要两处有效的全景图坐标。');
  return points.map(p=>[...p]);
}
