import {useEffect,useRef} from 'react'
import {Capacitor,registerPlugin} from '@capacitor/core'
const controls=registerPlugin<{configure:(p:{active:boolean;volume:boolean;title:string;chapter:string;playing:boolean})=>Promise<void>}>('ReaderMedia')
export function useMedia(title:string,chapter:string,active:boolean,playing:boolean,volume:boolean,action:(name:string)=>void){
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
      if(Capacitor.getPlatform()==='ios'){
        const ios=window as Window&{webkit?:{messageHandlers?:{readerMedia?:{postMessage:(o:object)=>void}}}}
        ios.webkit?.messageHandlers?.readerMedia?.postMessage({active:false,volume:false})
      }
      if(Capacitor.getPlatform()==='android')void controls.configure({title:'',chapter:'',active:false,playing:false,volume:false}).catch(()=>{})
    }
  },[])
  useEffect(()=>{
    if(Capacitor.getPlatform()==='android')void controls.configure({title,chapter,active,playing,volume}).catch(()=>{})
    if(Capacitor.getPlatform()==='ios'){
      const ios=window as Window&{webkit?:{messageHandlers?:{readerMedia?:{postMessage:(o:object)=>void}}}}
      const bridge=ios.webkit?.messageHandlers?.readerMedia
      bridge?.postMessage({title,chapter,active,playing,volume})
      if(bridge)return
    }
    const media=navigator.mediaSession
    if(!media||!active)return
    if(typeof MediaMetadata!=='undefined')media.metadata=new MediaMetadata({title,artist:chapter})
    media.playbackState=playing?'playing':'paused'
    const names=['play','pause','nexttrack','previoustrack','stop'] as const
    for(const n of names)try{media.setActionHandler(n,()=>handler.current(n))}catch{}
    return ()=>{
      for(const n of names)try{media.setActionHandler(n,null)}catch{}
      media.metadata=null;media.playbackState='none'
    }
  },[title,chapter,playing,active,volume])
}
