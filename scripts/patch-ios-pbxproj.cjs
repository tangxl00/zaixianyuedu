// 给 Capacitor iOS 工程加入端侧神经 TTS 原生依赖：
//  - sherpa-onnx SPM 2.0.3（iOS 15+）
//  - NeuralTtsPlugin.swift / BZ2Helper.{h,m}
//  - ObjC 桥接头（Swift 调 BZ2Helper）
//  - libbz2.tbd 链接
//  - IPHONEOS_DEPLOYMENT_TARGET 13.0 -> 15.0
const fs = require('fs')
const path = require('path')

const P = path.resolve(__dirname, '../ios/App/App.xcodeproj/project.pbxproj')
let s = fs.readFileSync(P, 'utf8')

function once(find, msg) {
  if (!s.includes(find)) throw new Error('anchor missing: ' + msg)
}
function replaceOnce(from, to, msg) {
  once(from, msg)
  s = s.replace(from, to)
}

// Podfile 平台版本：每次执行都确保 15.0（cap sync 可能重置为 13.0）。
const podfile = path.resolve(__dirname, '../ios/App/Podfile')
let pf = fs.readFileSync(podfile, 'utf8')
pf = pf.replace("platform :ios, '13.0'", "platform :ios, '15.0'")
fs.writeFileSync(podfile, pf, 'utf8')

// Capacitor 6 运行时通过 capacitor.config.json 的 packageClassList 注册插件。
// NeuralTtsPlugin.swift 是放在 App target 内的手写插件，不在 node_modules，
// cap sync 只会扫描 node_modules 插件，因此它生成的 packageClassList 为空，
// 导致 js 调用 NeuralTts.status() 抛 "not implemented"，Web 层误判为「设备不支持」。
// 这里把 Swift 类的 @objc 名显式加入注册表；必须在 cap sync 之后执行。
const capJsonPath = path.resolve(__dirname, '../ios/App/App/capacitor.config.json')
const capJson = JSON.parse(fs.readFileSync(capJsonPath, 'utf8'))
if (!Array.isArray(capJson.packageClassList)) capJson.packageClassList = []
if (!capJson.packageClassList.includes('NeuralTtsPlugin')) {
  capJson.packageClassList.push('NeuralTtsPlugin')
  fs.writeFileSync(capJsonPath, JSON.stringify(capJson, null, '\t') + '\n', 'utf8')
  console.log('registered NeuralTtsPlugin in capacitor.config.json')
} else {
  console.log('capacitor.config.json already registered NeuralTtsPlugin')
}

// 幂等：pbxproj 已打过补丁则跳过 pbxproj 部分（Podfile 与 config 已处理）。
if (s.includes('NeuralTtsPlugin.swift in Sources')) {
  console.log('pbxproj already patched')
  process.exit(0)
}

// 1) PBXBuildFile：三个新文件的 build 条目
replaceOnce(
  '/* Begin PBXBuildFile section */',
  `/* Begin PBXBuildFile section */
		9A0100010000000000000001 /* NeuralTtsPlugin.swift in Sources */ = {isa = PBXBuildFile; fileRef = 9A0100020000000000000002 /* NeuralTtsPlugin.swift */; };
		9A0100030000000000000003 /* BZ2Helper.m in Sources */ = {isa = PBXBuildFile; fileRef = 9A0100040000000000000004 /* BZ2Helper.m */; };
		9A0100050000000000000005 /* sherpa-onnx in Frameworks */ = {isa = PBXBuildFile; productRef = 9A0100060000000000000006 /* sherpa-onnx */; };
		9A0100070000000000000007 /* libbz2.tbd in Frameworks */ = {isa = PBXBuildFile; fileRef = 9A0100080000000000000008 /* libbz2.tbd */; };`,
  'PBXBuildFile section')

// 2) PBXFileReference：源码 + 系统库 + 包引用
replaceOnce(
  '/* Begin PBXFileReference section */',
  `/* Begin PBXFileReference section */
		9A0100020000000000000002 /* NeuralTtsPlugin.swift */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = NeuralTtsPlugin.swift; sourceTree = "<group>"; };
		9A0100040000000000000004 /* BZ2Helper.m */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.c.objc; path = BZ2Helper.m; sourceTree = "<group>"; };
		9A0100090000000000000009 /* BZ2Helper.h */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.c.h; path = BZ2Helper.h; sourceTree = "<group>"; };
		9A0100080000000000000008 /* libbz2.tbd */ = {isa = PBXFileReference; lastKnownFileType = "sourcecode.text-based-dylib-definition"; name = libbz2.tbd; path = usr/lib/libbz2.tbd; sourceTree = SDKROOT; };
		9A01000A000000000000000A /* XCRemoteSwiftPackageReference "sherpa-onnx" */ = {isa = XCRemoteSwiftPackageReference; repositoryURL = "https://github.com/k2-fsa/sherpa-onnx"; requirement = { kind = exactVersion; version = 2.0.3; }; };`,
  'PBXFileReference section')

// 3) PBXGroup：App 组加入三个源码文件
replaceOnce(
  `				504EC3071FED79650016851F /* AppDelegate.swift */,`,
  `				504EC3071FED79650016851F /* AppDelegate.swift */,
				9A0100020000000000000002 /* NeuralTtsPlugin.swift */,
				9A0100040000000000000004 /* BZ2Helper.m */,
				9A0100090000000000000009 /* BZ2Helper.h */,`,
  'App group children')

// 4) Frameworks group 加入 libbz2
replaceOnce(
  `				AF277DCFFFF123FFC6DF26C7 /* Pods_App.framework */,
			);
			name = Frameworks;`,
  `				AF277DCFFFF123FFC6DF26C7 /* Pods_App.framework */,
				9A0100080000000000000008 /* libbz2.tbd */,
			);
			name = Frameworks;`,
  'Frameworks group')

// 5) Frameworks build phase：sherpa-onnx SPM + libbz2
replaceOnce(
  `			files = (
				A084ECDBA7D38E1E42DFC39D /* Pods_App.framework in Frameworks */,
			);
			runOnlyForDeploymentPostprocessing = 0;
		};
/* End PBXFrameworksBuildPhase section */`,
  `			files = (
				A084ECDBA7D38E1E42DFC39D /* Pods_App.framework in Frameworks */,
				9A0100050000000000000005 /* sherpa-onnx in Frameworks */,
				9A0100070000000000000007 /* libbz2.tbd in Frameworks */,
			);
			runOnlyForDeploymentPostprocessing = 0;
		};
/* End PBXFrameworksBuildPhase section */`,
  'Frameworks build phase')

// 6) PBXNativeTarget：packageReferences + productRefs
replaceOnce(
  `			productReference = 504EC3041FED79650016851F /* App.app */;
			productType = "com.apple.product-type.application";`,
  `			packageProductDependencies = (
				9A0100060000000000000006 /* sherpa-onnx */,
			);
			productReference = 504EC3041FED79650016851F /* App.app */;
			productType = "com.apple.product-type.application";`,
  'NativeTarget packageProductDependencies')

// 7) PBXProject：packageReferences 加入远程包
replaceOnce(
  `			packageReferences = (
			);`,
  `			packageReferences = (
				9A01000A000000000000000A /* XCRemoteSwiftPackageReference "sherpa-onnx" */,
			);`,
  'PBXProject packageReferences')

// 8) Sources build phase：两个 .m/.swift
replaceOnce(
  `			files = (
				504EC3081FED79650016851F /* AppDelegate.swift in Sources */,
			);
			runOnlyForDeploymentPostprocessing = 0;
		};
/* End PBXSourcesBuildPhase section */`,
  `			files = (
				504EC3081FED79650016851F /* AppDelegate.swift in Sources */,
				9A0100010000000000000001 /* NeuralTtsPlugin.swift in Sources */,
				9A0100030000000000000003 /* BZ2Helper.m in Sources */,
			);
			runOnlyForDeploymentPostprocessing = 0;
		};
/* End PBXSourcesBuildPhase section */`,
  'Sources build phase')

// 9) XCSwiftPackageProductDependency 段（在 PBXVariantGroup 前插入）
replaceOnce(
  `/* Begin PBXVariantGroup section */`,
  `/* Begin XCSwiftPackageProductDependency section */
		9A0100060000000000000006 /* sherpa-onnx */ = {isa = XCSwiftPackageProductDependency; package = 9A01000A000000000000000A /* XCRemoteSwiftPackageReference "sherpa-onnx" */; productName = "sherpa-onnx"; };
/* End XCSwiftPackageProductDependency section */

/* Begin PBXVariantGroup section */`,
  'XCSwiftPackageProductDependency section')

// 10) 部署目标 13.0 -> 15.0（Podfile 也要改）
s = s.split('IPHONEOS_DEPLOYMENT_TARGET = 13.0;').join('IPHONEOS_DEPLOYMENT_TARGET = 15.0;')

// 11) 桥接头：Swift 调 BZ2Helper（ObjC 类）
s = s.split('SWIFT_OBJC_BRIDGING_HEADER = ').length > 1
  ? s // 已有桥接头则不覆盖（本项目确认没有）
  : s.replace(/(SWIFT_VERSION = [\d.]+;)/g, '$1\n\t\t\t\tSWIFT_OBJC_BRIDGING_HEADER = "App/BZ2Helper.h";')

fs.writeFileSync(P, s, 'utf8')
console.log('patched pbxproj:', P)
console.log('patched Podfile:', podfile)
