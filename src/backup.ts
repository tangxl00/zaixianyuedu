import { readerStorage as localStorage } from './account/storage'
import { CUSTOM_KEY, saveCustomSources } from './booksource/custom'
import { ALL_SOURCES, normalizeImportedSource } from './booksource/registry'
import { Capacitor } from '@capacitor/core'
import { applySyncSnapshot, buildSyncSnapshot, loadSettings, loadShelf, saveSettings, type Settings, type SyncSnapshot } from './store'
import { library, readBody, storeBody } from './library'

const configKeys=['zyyue.sources.v1','zyyue.discoverSource.v1','zyyue_custom_sources_v1','zyyue.layouts','zyyue.blocked','zyyue.voices','zyyue.recentVoice','zyyue.ttsRoleMap.v1','zyyue.ttsRate.v1','zyyue.ttsRoleRead.v1','zyyue.ttsSid.v1']
type Backup = {extras?:Record<string,string>;format: 'reader-1'; data: SyncSnapshot; prefs: Partial<Settings>; missing?: string[]}
export async function snapshot(): Promise<Backup> {
  const data = buildSyncSnapshot()
  const originals = new Map(loadShelf().map(book => [book.url, book]))
  const missing: string[] = []
  for (const b of data.shelf) if (b.local) {
    b.content = await readBody(originals.get(b.url)!)
    if (!b.content) {
      delete b.content
      missing.push(b.url)
    }
  }
  const {syncCode,...prefs}=loadSettings()
  const extras=Object.fromEntries(configKeys.filter(k=>localStorage.getItem(k)!==null).map(k=>[k,localStorage.getItem(k)!]))
  if (ALL_SOURCES.length) extras[CUSTOM_KEY] = JSON.stringify(ALL_SOURCES)
  return {format:'reader-1',data,prefs,missing,extras}
}

export async function exportFile(file:File) {
  if(Capacitor.isNativePlatform()){
    const {Filesystem,Directory,Encoding}=await import('@capacitor/filesystem')
    const {Share}=await import('@capacitor/share')
    const path='exports/'+Date.now()+'-'+file.name
    const binary=file.type.startsWith('image/')
    const data=binary?await new Promise<string>((resolve,reject)=>{
      const reader=new FileReader()
      reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file)
    }):await file.text()
    const {uri}=await Filesystem.writeFile({path,directory:Directory.Cache,encoding:binary?undefined:Encoding.UTF8,data,recursive:true})
    await Share.share({title:'保存到文件',files:[uri]})
    return
  }
  if (navigator.canShare?.({ files:[file] })) {
    await navigator.share({files:[file]})
    return
  }
  const url=URL.createObjectURL(file)
  const link=document.createElement('a')
  link.download=file.name
  link.href=url
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(()=>URL.revokeObjectURL(url),60000)
}

export async function restore(raw:Backup) {
  const data=raw?.data
  const missing = new Set(Array.isArray(raw?.missing) ? raw.missing : [])
  if(raw?.format!=='reader-1'||data?.v!==1||!Array.isArray(data.shelf)||!Array.isArray(data.notes)||
     !Array.isArray(data.history)||!data.stats ||!data.shelf.every(b=>b && typeof b.name==='string' && typeof b.url==='string' &&
       !!b.local === b.url.startsWith('local://') && (!b.local ||
       (typeof b.content==='string' && b.content.trim()) || (b.content == null && missing.has(b.url)))))
    throw new Error('无效备份，未修改书架')
  if (new Set(data.shelf.map(b=>b.url)).size !== data.shelf.length) throw new Error('备份中有重复书目')
  const warning = missing.size ? '备份中有 '+missing.size+' 本书仅含书目和进度。' : ''
  if(!confirm(warning+'合并 '+data.shelf.length+' 本书和 '+data.notes.length+' 条笔记与书签，并恢复阅读设置？同书保留本机原文。'))return false
  const prefs=loadSettings()
  for(const key of Object.keys(prefs) as (keyof Settings)[]) {
    const v=raw.prefs?.[key]
    if(key!=='syncCode' && typeof v===typeof prefs[key]) Object.assign(prefs,{[key]:v})
  }
  if (![2,3,4].includes(prefs.columns) || prefs.fontSize<14 || prefs.fontSize>34 || prefs.padX>44 || prefs.padX<0 ||
      prefs.lineHeight<1 || prefs.lineHeight>3 || prefs.brightness<0.1 || prefs.brightness>1.5) throw new Error('排版设置超出范围')
  if(!Array.isArray(prefs.tapZones)||prefs.tapZones.length!==9||prefs.tapZones[4]!=='menu')throw new Error('点击区域无效')
  for(const k of configKeys){
    const v=raw.extras?.[k]
    if(v===undefined)continue
    if(typeof v!=='string')throw new Error('配置无效')
    if(['zyyue.blocked','zyyue.voices','zyyue.recentVoice','zyyue_custom_sources_v1'].includes(k)&&!Array.isArray(JSON.parse(v)))throw new Error('配置列表无效')
    if(['zyyue.layouts','zyyue.sources.v1','zyyue.ttsRoleMap.v1'].includes(k)&&!JSON.parse(v))throw new Error('配置内容无效')
  }
  const restored = raw.extras?.[CUSTOM_KEY] ? (JSON.parse(raw.extras[CUSTOM_KEY]) as unknown[]).map(item => {
    const source = normalizeImportedSource(item)
    if (!source) throw new Error('备份中有无效书源')
    return source
  }) : null
  if(prefs.customFont&&!await library('books','get','font:'+prefs.customFont))prefs.customFont=''
  const original=await snapshot()
  const available = new Set(original.data.shelf.filter(b=>b.local && b.content).map(b=>b.url))
  const staged: string[] = []
  const keys=['shelf.v1','readHistory.v1','notes.v1','readStats.v1','settings.v4'].map(k=>'zyyue.'+k).concat(configKeys)
  try {
    for (const b of data.shelf) {
      delete b.bodyId
      if (b.local && b.content && !available.has(b.url)) {
        b.bodyId = await storeBody(b.content)
        staged.push(b.bodyId)
      }
      delete b.content
    }
    await library('backup','put','before',original)
  } catch (e) {
    await Promise.allSettled(staged.map(id=>library('books','delete',id)))
    throw e
  }
  const before=keys.map(k=>localStorage.getItem(k))
  try {
    for(const k of configKeys)if(k!==CUSTOM_KEY && raw.extras?.[k]!=null)localStorage.setItem(k,raw.extras[k])
    applySyncSnapshot(data)
    saveSettings(prefs)
    if (restored) {
      await saveCustomSources(restored)
      ALL_SOURCES.splice(0, ALL_SOURCES.length, ...restored)
    }
  } catch (e) {
    keys.forEach(k=>localStorage.removeItem(k))
    before.forEach((v,i)=>{if(v!==null)localStorage.setItem(keys[i],v)})
    await Promise.allSettled(staged.map(id=>library('books','delete',id)))
    throw e
  }
  return true
}
