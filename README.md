# 读书（zaixianyuedu）

仿 tingshu 风格的在线读书 App，内置速读谷书源。一套 React 代码编译 **Android + iOS 双端**，**不编译 PC 端**（无 Electron / 桌面端工程）。

<!-- VERSION:BEGIN -->
**当前版本：v2.2.0-preview.1** · [GitHub Actions 双端预览](https://github.com/tangxl00/zaixianyuedu/actions/workflows/mobile-preview.yml?query=branch%3Areader-experience-preview) · [正式版本](https://github.com/tangxl00/zaixianyuedu/releases)

预览分支只生成独立 Android 调试包与未签名 iOS IPA，不发布 Release。iOS 需要使用自己的证书与描述文件签名。请先备份阅读数据，自定义书源配置可能包含私人信息。
<!-- VERSION:END -->

## 本版功能

- 保留启动动画，并行准备目录与正文，按网络条件预取相邻章节。已下载章节可离线阅读。
- 阅读器支持自定义字体、配色、个人排版、常用字繁简转换、净化、触控分区、横屏双页、书签与精确续读。长目录按可见区域渲染。
- 发现支持多源合并、筛选、屏蔽、同作者作品和基于本地阅读记录的推荐。日期、状态、排行以书源提供的字段为准。完整检测会请求样本书的搜索、详情、目录与首章。
- 听书支持逐句暂停、点段起读、跨章、角色音色、读音替换与系统播放控制。系统后台策略、音量键和外设行为会因设备而异。
- 「我的」提供阅读日历与目标、听书统计、摘抄卡、分组筛选和导出。备份包含本地书籍与主要配置，不含同步码、字体文件和网络下载。云端同步仅合并书架、进度、笔记和统计。
- [预览验收清单](PREVIEW.md) 按原始编号列出 172 项优化与验证范围。

## 技术栈

- React 18 + TypeScript + Vite + HashRouter（Web 内核）
- Capacitor 6 原生容器：仓库内只有 `android/` 与 `ios/` 两个原生工程
- 原生网络走 `CapacitorHttp`，规避 WebView 跨域；Android 的 `arraybuffer` 响应为 base64，统一还原字节后解码
- Legado 3.x 书源规则引擎：`@css:` / Default 规则、正则净化、DOMParser 解析
- `iconv-lite` 处理 UTF-8 / GBK，直连优先、失败回落中转 `/api/raw`
- `localStorage` 持久化书架、阅读记录、设置与搜索历史
- 线上更新：中转 `/api/update` 读取 GitHub `releases/latest`，按平台自动打开 apk / ipa 直链
- iOS 打包：GitHub Actions（`macos-latest` + `xcodebuild`，推送 `ios-*` tag 触发）

## 功能

**书架**
- 宽度自适应一行三列宫格 / 列表模式切换，封面比例适中，一屏约三行
- 最近阅读、搜索、分组、拖动、置顶、批量操作与撤销。TXT、文字 EPUB 批量导入，正文单独保存到 IndexedDB。
- 新书退出阅读时提示加入书架；阅读记录按书去重，只保留最新章节

**发现 / 搜索**
- 玄幻 / 仙侠 / 都市 / 历史 / 军事 / 科幻 / 言情 七个分类
- 多书源并发搜索并按书名去重，结果标注来源书源；原地输入搜索框、搜索历史
- 书籍详情：书名、作者、分类、字数、简介、封面、整本目录

**阅读器**
- 物理分页左右翻页：左 / 右点击区 + 左滑 / 右滑，越界自动翻章
- 五种翻页模式可见差异：仿真 / 平移 / 覆盖 / 上下 / 无
- 点击屏幕中间唤起菜单，返回箭头与菜单同步显隐；菜单唤起后点击任意位置收起
- 底部菜单仅文字（目录 / 昼夜 / 设置）；页码与「上一章 / 下一章」底部同排常显，正文不越过该行
- 设置顺序：亮度 → 字体大小 → 字体选择（黑体 / 宋体 / 楷体 / 仿宋）→ 阅读主题 → 翻页
- 章节倒序、目录定位、正文两端对齐；后 5 章预缓存
- 进度细化到「第几章第几页」，每次打开自动续读
- iOS 刘海 / Home Indicator 与 Android 状态栏安全区适配

**我的**
- 阅读记录独立页、昼夜模式、清理缓存
- 书源管理：一键检测各书源延迟，按需启用 / 停用书源（默认启用速读谷与全本小说网，繁体源默认关闭）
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

```bash
npm run build          # prebuild 会自动校验 README 版本是否同步
npx cap sync android
cd android && ./gradlew assembleDebug
```

产物：`android/app/build/outputs/apk/debug/app-debug.apk`。

iOS 需 macOS + Xcode，仓库通过打 `ios-*` tag 触发 GitHub Actions 产出 IPA：

```bash
git tag ios-1.5.5-xxx && git push origin ios-1.5.5-xxx
```

也可在 macOS 上执行 `npm run build:ios`（内部为 `cap sync ios && cap build ios`）。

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
# 4. 出双端包并发布 Release 后，把 README 一并推送到 main
```

`npm run readme:sync` 只更新 `<!-- VERSION:BEGIN -->` 区块（版本号与双端下载直链）与 `package.json` 的 `version`；不再维护版本记录表。`scripts/check-readme.mjs` 是 `prebuild` 钩子，仅校验版本号、下载直链与 package.json 一致性，不一致时给出修复命令并中止构建。
