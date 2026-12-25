export function gesture(dx:number,dy:number,threshold:number,vertical:boolean){
  const [main,cross]=vertical?[dy,dx]:[dx,dy]
  if(Math.abs(main)>=threshold && Math.abs(main)>Math.abs(cross)*1.25)return main<0?1:-1
  return 0
}
export function tapAction(x:number,y:number,zones:string[]){
  const cell=Math.min(2,Math.floor(3*y/innerHeight))*3+Math.min(2,Math.floor(3*x/innerWidth))
  return cell===4?'menu':zones[cell]
}
