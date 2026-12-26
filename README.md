# 读书（zaixianyuedu）

仿 tingshu 风格的在线读书 App，内置速读谷书源。一套 React 代码编译 **Android + iOS 双端**，**不编译 PC 端**（无 Electron / 桌面端工程）。

<!-- VERSION:BEGIN -->
**当前版本：v2.2.2** · [Android APK 直链](https://github.com/tangxl00/zaixianyuedu/releases/download/v2.2.2/zaixianyuedu-v2.2.2.apk) · [iOS IPA 直链](https://github.com/tangxl00/zaixianyuedu/releases/download/v2.2.2/zaixianyuedu-v2.2.2.ipa) · [全部 Releases](https://github.com/tangxl00/zaixianyuedu/releases)
<!-- VERSION:END -->

Android 正式包沿用 v2.1.3、v2.2.0 和 v2.2.1 的包名及签名，可覆盖升级。独立预览包与正式版不共享数据，切换前请先导出备份。iOS 提供未签名 IPA，需要使用自己的证书与描述文件签名。

## 本版功能

- 启动后进入书架，点击最近阅读卡片继续上次的进度。启动时并行准备目录与正文，已下载章节可离线阅读。
- 阅读器支持自定义字体、配色、个人排版、常用字繁简转换、净化、触控分区、横屏双页、书签与精确续读。长目录按可见区域渲染。
- 发现页推荐与分类使用封面宫格，搜索结果按单列展示。顶部三个下拉菜单只显示当前选项。推荐和分类可以组合，切换书源时保留两项选择。日期、状态、排行以书源提供的字段为准。
- 听书只使用现有云端语音。iOS 原生播放器播放云端 MP3，支持逐句高亮、暂停、点段起读、跨章、角色音色与系统播放控制。失败时保留当前句，可点击重试。系统后台策略、音量键和外设行为会因设备而异。
- 「我的」提供阅读记录、统计、同步、昼夜模式与缓存清理。离线下载与备份位于「书架 → 更多 → 离线与备份」。备份包含本地书籍与主要配置，不含同步码、字体文件和网络下载。
- [v2.2.0 历史验收清单](PREVIEW.md) 记录 v2.2.0 的优化范围。

## 技术栈

- React 18 + TypeScript + Vite + HashRouter（Web 内核）
- Capacitor 6 原生容器：仓库内只有 `android/` 与 `ios/` 两个原生工程
- 原生网络走 `CapacitorHttp`，规避 WebView 跨域；Android 的 `arraybuffer` 响应为 base64，统一还原字节后解码
- Legado 3.x 书源规则引擎：`@css:` / Default 规则、正则净化、DOMParser 解析
- `iconv-lite` 处理 UTF-8 / GBK，直连优先、失败回落中转 `/api/raw`
- `localStorage` 持久化书架、阅读记录、设置与搜索历史
- 线上更新从 GitHub Releases 获取正式版并按平台打开 APK 或 IPA 原始下载链接。网络异常时会提示暂时无法确认版本。
- 腾讯云 CloudBase 仅分发 `/reader/novel-sources.json` 书源规则。开发测试默认使用听书环境的独立路径，正式分发前请用 `VITE_SOURCE_PACK_URL` 指定已备案的 HTTPS 书源地址。
- 移动端打包：GitHub Actions 在 Ubuntu 与 macOS 上分别构建 Android 与 iOS

## 功能

**书架**
- 宽度自适应一行三列宫格 / 列表模式切换，封面比例适中，一屏约三行
- 最近阅读、搜索、分组、拖动、置顶、批量操作与撤销。TXT、文字 EPUB 批量导入，正文单独保存到 IndexedDB。
- 新书退出阅读时提示加入书架；阅读记录按书去重，只保留最新章节

**发现 / 搜索**
- 书源、热门 / 新书 / 完结、玄幻 / 仙侠 / 都市等分类均用单列下拉菜单，展开时书籍位置保持不变。
- 多书源并发搜索，按书名和作者合并结果，可切换来源，历史屏蔽记录仍可恢复。
- 书籍详情：书名、作者、分类、字数、简介、封面、整本目录

**阅读器**
- 物理分页左右翻页：左 / 右点击区 + 左滑 / 右滑，越界自动翻章
- 五种翻页模式可见差异：仿真 / 平移 / 覆盖 / 上下 / 无
- 点击屏幕中间唤起菜单，返回箭头与菜单同步显隐；菜单唤起后点击任意位置收起
- 底部菜单依次为目录、听书、笔记、排版、亮度、夜间。换源按钮保留在右下角。打开菜单后隐藏上下章按钮和章节进度条。
- 排版按行列出字号、字体、版式、详细布局、主题和翻页。点击底部亮度按钮展开滑块。
- 章节倒序、目录定位、正文两端对齐；后 5 章预缓存
- 记录章节及页码，从书架手动续读。
- iOS 刘海 / Home Indicator 与 Android 状态栏安全区适配

**我的**
- 昼夜模式可选日间、夜间、跟随系统。
- 清理缓存同时移除临时目录与正文，合计超过 50 MB 时自动清理。保留书架、进度、笔记、本地书和主动下载的内容。
- 书源管理支持云端同步、延迟检测和启用或停用书源。导入时先选择链接、JSON 文件或粘贴文本，预览新增、更新和跳过的条目后再确认。
- 检查更新：列出当前版本与最新版本、更新说明，由用户选择「立即更新」或「暂不更新」
- 页面底部展示免责声明

## 开发

```bash
npm install
npm run dev            # http://127.0.0.1:5173（浏览器预览，经中转取数）
npm run dev:server     # 本地 API 代理（仅开发调试用）
```

浏览器预览使用 HashRouter；正式包在原生容器内用 `CapacitorHttp` 直连书源。

## 双端编译

[双端工作流](.github/workflows/mobile-preview.yml) 先运行版本校验、Web 构建和移动阅读回归测试。通过后，Android 与 iOS 使用同一份 Web 产物并行构建。

- `reader-experience-preview` 分支生成独立包名的 Android 调试包和未签名 IPA。
- `release/v*` 分支生成正式包名的 Android Release APK 和未签名 IPA。下载附件后先核验 SHA-256，再用上一正式版的证书为 APK 签名，核对包名、版本号和签名后上传至 GitHub Release。签名密钥不提交到仓库。
- 运行时版本、README 下载地址与发布标签必须对应。IPA 使用者需自行签名，更新前请备份阅读数据。

## 内置书源

`src/booksource/registry.ts` 为统一书源注册表，内置 2 个小说书源（Legado 3.x 规则，均经端到端检测可用）：

| 书源 | 域名 | 语言 | 默认 | 检测 |
|---|---|---|---|---|
| 速读谷 | sudugu520.com | 简体 | 启用 | 搜索/详情/目录/正文全通 |
| 全本小说网 | quanben.io | 简体 | 启用 | 搜索/详情/目录/正文全通 |

> 2026-12-02 端到端实测：原笔趣阁（biquge.tw，网关超时 502）、小说狂人（czbooks.net）、天网小说（twkan.com，均解析到 IPv6 + Cloudflare 403）已确认不可达，从注册表移除。仅保留小说源，非小说内容与失效源不再内置。

- 搜索并发请求所有启用书源，按「书名 + 作者」去重；繁体转换模块 `zh.ts` 保留以兼容历史书架数据
- 速读谷搜索 `/i/sor.aspx?key={{key}}`（UTF-8），列表 `div.container > div.item`、目录 `#list li`、正文 `div.con`、翻页 `.prenext`
- 全本小说网搜索 `/index.php?c=book&a=search&keywords=`，列表 `div.list2`、目录 `ul.list3 li`、正文 `#content`
- 书源管理可一键检测延迟并按需启用 / 停用；网络策略为直连优先，TLS 异常时回落中转 `RELAY_BASE/api/raw`



## 维护约定：每次发版必须同步本页

GitHub 仓库首页展示的就是本文件。每次迭代按以下顺序执行，缺少任一步 `npm run build` 会直接失败：

```bash
# 1. 修改 src/update.ts 中的 APP_VERSION（按 1.5.1 → 1.5.2 → … 递增）
# 2. 同步 README 版本与下载直链，并同步 package.json version
npm run readme:sync -- --notes "本版变更说明"
# 3. 构建（prebuild 自动校验 README / package.json / APP_VERSION 三者一致）
npm run build
# 4. 推送 release/v<版本号>，核验双端产物并为 APK 签名后发布 Release，同步 main
```

`npm run readme:sync` 只更新 `<!-- VERSION:BEGIN -->` 区块（版本号与双端下载直链）与 `package.json` 的 `version`；不再维护版本记录表。`scripts/check-readme.mjs` 是 `prebuild` 钩子，仅校验版本号、下载直链与 package.json 一致性，不一致时给出修复命令并中止构建。
