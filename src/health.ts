const events:{time:number;kind:string;ms:number}[]=[]
let hits=0,misses=0
export function metric(kind:string,start=performance.now()){
  if(kind==='内存命中'||kind==='磁盘命中')hits++
  if(kind==='网络正文')misses++
  events.push({time:Date.now(),kind,ms:Math.round(performance.now()-start)})
  if(events.length>120)events.shift()
}
export function diagnostics(){
  return {hits,misses,hitRate:hits+misses?Math.round(hits/(hits+misses)*100)+'%':'暂无',events}
}
const failures=new Map<string,{count:number;until:number}>()
const waiting:(()=>void)[]=[]
let slots=4
export async function limited<T>(action:()=>Promise<T>):Promise<T>{
  if(slots>0)slots--
  else await new Promise<void>(resolve=>waiting.push(resolve))
  try{return await action()}
  finally{const next=waiting.shift();if(next)next();else slots++}
}
export async function guarded<T>(key:string,action:()=>Promise<T>,signal?:AbortSignal){
  return limited(async()=>{
    if(signal?.aborted)throw new Error('已取消')
    const previous=failures.get(key)
    if(previous&&Date.now()<previous.until)throw new Error('该源连续失败，已暂停一分钟，请稍后重试或换源')
    try{const value=await action();failures.delete(key);return value}
    catch(e){
      if(!signal?.aborted){
        const count=(failures.get(key)?.count||0)+1
        failures.set(key,{count,until:count>=3?Date.now()+60000:0})
      }
      throw e
    }
  })
}
