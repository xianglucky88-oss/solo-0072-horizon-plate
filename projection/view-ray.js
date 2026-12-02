export function viewRay(camera,x,y){
  const {width,height}=camera.settings;
  const h=(2*(x+.5)-width)/width*camera.tan;
  const v=(height-2*(y+.5))/width*camera.tan;
  return [0,1,2].map(i=>camera.forward[i]+camera.right[i]*h+camera.up[i]*v);
}
