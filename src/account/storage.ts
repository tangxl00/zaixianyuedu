// Only switch accounts by reloading. Cached modules and open DB connections live for one account.
const ownerKey = 'reader.legacyOwner'
let namespace: string | undefined
export function storageName(key: string) { return (namespace ?? '') + key }

function scoped(storage: 'localStorage' | 'sessionStorage') {
  return {
    getItem: (key: string) => globalThis[storage].getItem(storageName(key)),
    setItem: (key: string, value: string) => globalThis[storage].setItem(storageName(key), value),
    removeItem: (key: string) => globalThis[storage].removeItem(storageName(key))
  }
}
export const readerStorage = scoped('localStorage')
export const readerSession = scoped('sessionStorage')

export async function hasLegacyData() {
  if (localStorage.getItem(ownerKey)) return false
  const shared = ['zyyue.appconfig.v1','zyyue.update.latest']
  if (Object.keys(localStorage).some(key => /^zyyue[._]/.test(key) && !shared.includes(key))) return true
  if (indexedDB.databases) return (await indexedDB.databases()).some(db => db.name === 'zyyue-library')
  // Older WebViews cannot enumerate databases. Abort creation on a clean install.
  return new Promise<boolean>((resolve,reject) => {
    const request = indexedDB.open('zyyue-library')
    request.onupgradeneeded = () => { request.transaction?.abort(); resolve(false) }
    request.onsuccess = () => { request.result.close(); resolve(true) }
    request.onerror = () => reject(Error('无法检查旧书库，请检查设备存储'))
  })
}

export async function selectStorage(id: string, legacy?: boolean) {
  const select = () => {
    if (namespace !== undefined) throw Error('切换账号需要重新加载')
    if (legacy !== undefined && !localStorage.getItem(ownerKey))
      localStorage.setItem(ownerKey, legacy ? id : 'archived')
    namespace = localStorage.getItem(ownerKey) === id ? '' : 'reader.' + id + '.'
  }
  if (navigator.locks) await navigator.locks.request(ownerKey, select)
  else select()
}
