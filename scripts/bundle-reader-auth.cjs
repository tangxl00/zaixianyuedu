const fs = require('node:fs')
const path = require('node:path')
const { buildSync } = require('esbuild')
const root = path.resolve(__dirname, '..')
if (!process.argv[2]) throw Error('请指定输出父目录')
const dest = path.resolve(process.argv[2], 'reader-auth')
if (fs.existsSync(dest) && fs.readdirSync(dest).length) throw Error('输出目录必须为空')
const src = path.join(root, 'cloudfunctions', 'reader-auth')
const sdk = require.resolve('@cloudbase/node-sdk', { paths:[src] })
const version = require(path.join(path.dirname(sdk),'..','package.json')).version
if (version !== require(path.join(src, 'package.json')).dependencies['@cloudbase/node-sdk'])
  throw Error('请安装 reader-auth 指定的 SDK 版本')
buildSync({
  entryPoints:[path.join(src,'index.js')], outfile:path.join(dest,'index.js'),
  bundle:true, minify:true, platform:'node', target:'node22', format:'cjs',
  nodePaths:(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)
})
console.log('已生成读书事件函数', dest)
