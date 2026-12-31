import {useEffect,useRef} from 'react'
import {Capacitor,registerPlugin} from '@capacitor/core'
import {idleProgress} from './SpeechTiming'
type Progress = typeof idleProgress
type MediaState = Progress & {active:boolean;volume:boolean;title:string;chapter:string;playing:boolean}
const controls=registerPlugin<{configure:(p:MediaState)=>Promise<void>}>('ReaderMedia')
function iosMedia() {
  const ios=window as Window&{webkit?:{messageHandlers?:{readerMedia?:{postMessage:(o:object)=>void}}}}
  return Capacitor.getPlatform()==='ios' ? ios.webkit?.messageHandlers?.readerMedia : undefined
}
export function useMedia(title:string,chapter:string,active:boolean,playing:boolean,volume:boolean,progress:Progress,action:(name:string)=>void){
  const handler=useRef(action)
  handler.current=action
  useEffect(()=>{
    const receive=(e:Event)=>handler.current((e as CustomEvent<string>).detail||(e as Event&{action:string}).action)
    const interrupt=()=>handler.current('pause')
    window.addEventListener('reader-control',receive)
    // iOS 由 AVAudioSession 专门通知拔耳机和系统中断。激活播放会话也可能触发 devicechange。
    const devices = Capacitor.getPlatform() === 'ios' ? undefined : navigator.mediaDevices
    devices?.addEventListener('devicechange',interrupt)
    window.addEventListener('reader-interrupt',interrupt)
    return ()=>{
      window.removeEventListener('reader-control',receive)
      window.removeEventListener('reader-interrupt',interrupt)
      devices?.removeEventListener('devicechange',interrupt)
      const stopped={title:'',chapter:'',active:false,playing:false,volume:false,...idleProgress}
      iosMedia()?.postMessage(stopped)
      if(Capacitor.getPlatform()==='android')void controls.configure(stopped).catch(()=>{})
    }
  },[])
  useEffect(()=>{
    const media=navigator.mediaSession
    if(iosMedia()||!media||!active)return
    if(typeof MediaMetadata!=='undefined')media.metadata=new MediaMetadata({title,artist:chapter})
    const names=['play','pause','nexttrack','previoustrack','stop'] as const
    for(const n of names)try{media.setActionHandler(n,()=>handler.current(n))}catch{}
    return ()=>{
      for(const n of names)try{media.setActionHandler(n,null)}catch{}
      media.metadata=null;media.playbackState='none'
      try{media.setPositionState?.()}catch{}
    }
  },[title,chapter,active])
  // 只在播放边界同步时钟，进度更新不重建媒体按键或重置会话。
  useEffect(()=>{
    const state={title,chapter,active,playing,volume,...(active ? progress : idleProgress)}
    if(Capacitor.getPlatform()==='android')void controls.configure(state).catch(()=>{})
    const bridge=iosMedia()
    if(bridge){bridge.postMessage(state);return}
    const media=navigator.mediaSession
    if(!media||!active)return
    media.playbackState=playing&&state.advancing?'playing':'paused'
    try {
      if(state.durationMs>0)media.setPositionState?.({
        duration:state.durationMs/1000,position:state.positionMs/1000,playbackRate:1
      })
      else media.setPositionState?.()
    } catch { /* 部分系统 WebView 不支持设置播放进度 */ }
  },[title,chapter,playing,active,volume,progress])
}
