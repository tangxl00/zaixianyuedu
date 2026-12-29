// Existing reading regressions use a browser fixture that owns the legacy book library.
const state = {
  user:{id:'fixture',name:'阅读测试',role:'user',disabled:false,until:null},mode:'invite',setup:false
}
module.exports = async page => {
  await page.addInitScript(()=>localStorage.setItem('reader.legacyOwner','fixture'))
  await page.route('**/api/accounts/session', route=>route.fulfill({json:state}))
}

// Install after the simulated iOS bridge when testing a build with a configured HTTPS origin.
module.exports.bridge = '\n;(' + function(state){
  const cap=window.Capacitor
  cap.PluginHeaders=[...(cap.PluginHeaders||[]),{name:'CapacitorHttp',methods:[{name:'request',rtype:'promise'}]}]
  const original=cap.nativePromise.bind(cap)
  cap.nativePromise=(plugin,method,options)=>{
    if(plugin==='CapacitorHttp' && method==='request' && options.url.endsWith('/api/accounts/session'))
      return Promise.resolve({status:200,data:state})
    return original(plugin,method,options)
  }
}.toString() + ')(' + JSON.stringify(state) + ');'
