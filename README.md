# 读书（zaixianyuedu）

仿 tingshu 风格的在线读书 App，内置速读谷书源。一套 React 代码编译 **Android + iOS 双端**，**不编译 PC 端**（无 Electron / 桌面端工程）。

<!-- VERSION:BEGIN -->
**当前版本：v1.6.4** · [Android APK 直链](https://github.com/tangxl00/zaixianyuedu/releases/download/v1.6.4/zaixianyuedu-v1.6.4.apk) · [iOS IPA 直链](https://github.com/tangxl00/zaixianyuedu/releases/download/v1.6.4/zaixianyuedu-v1.6.4.ipa) · [全部 Releases](https://github.com/tangxl00/zaixianyuedu/releases)
<!-- VERSION:END -->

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
- 按阅读时间或书名排序、本地 txt 导入、阅读进度显示、继续阅读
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

## 版本记录

<!-- CHANGELOG:BEGIN -->
| 版本 | 日期 | 主要变更 |
| --- | --- | --- |
| v1.6.4 | 2026-12-02 | 端到端检测书源可用性，仅保留速读谷与全本小说网两个可用小说源，移除笔趣阁/小说狂人/天网小说三个不可达源 |
| v1.6.3 | 2026-12-02 | 字体面板内容左对齐；内置思源字体库（思源黑体/宋体/霞鹜文楷/仿宋）真实字体文件，切换即刻生效；发现页书籍目录增加正序倒序；阅读器上一章下一章移至底部两端、页码居中 |
| v1.6.2 | 2026-12-02 | 阅读器菜单精简：去返回/书架、字体面板去布局主题亮度二级入口、布局面板去字体名称、亮度独立面板、实装黑体宋体楷体仿宋切换；页码栏仅居中页码与上一章下一章；顶部章节名常显去读书前缀；末章末页再翻提示已是最后一页 |
| v1.6.1-beta.1 | 2026-12-02 | 爱阅记 UI 层重做：12 套主题配色与 6 套布局预设、爱阅记风格底部菜单与页码组件，beta 预览版 |
| v1.6.1 | 2026-12-02 | 书架更新角标支持一键刷新（顶部⟳与角标点击，强制绕过缓存）；目录增加正序/倒序切换；翻页模式对齐爱阅记九种（仿真/上下滑动分章/上下滑动连续/左右覆盖/左右平移/上下覆盖/上下平移/渐进淡出/无动画）；布局面板支持字号/加粗/字间距/上边距/正文距调节；修复返回上一页仍播放向右翻动画的方向错误 |
| v1.6.0 | 2026-12-02 | 修复速读谷分章偏移（下一章标题不再混入上一章）；阅读正文严格锁定在内容区不越过页码栏（红线写死）；五种翻页模式按选择真实呈现差异化动画；书架非完本书启动检测更新并显示「有更新」角标；书籍/目录/分类持久化缓存与并发预取提速；阅读器排版对标爱阅记（首行缩进两字、标题加粗居中、段距、页脚时间电量） |
| v1.5.9 | 2026-12-01 | 修复书架续读页码被重置为第一页的问题，精确恢复到上次章内具体页；搜索改为全源并发并保留各书源同名结果、结果标注来源供用户自选；发现页新增书源下拉，分类按所选书源加载；书源管理列表仅显示书源名称 |
| v1.5.8 | 2026-12-01 | 修复书源可达性检测：Cloudflare 403 / 404 挑战页不再误报为不可达，新增「站点限制 / 网络受限 / 不可达」三态展示；笔趣阁网络超时降级为网络受限；中转探测端点与书源白名单扩展 |
| v1.5.7 | 2026-12-01 | 书源管理支持延迟检测与选择性启用，新增全本/笔趣阁/小说狂人/天网四书源并繁体转简体；检查更新改为选择式并加免责声明；阅读器设置重排、新增字体选择与翻页差异化、正文不越过底部按钮行 |
| v1.5.6 | 2026-12-01 | 阅读器菜单显示章节名、翻章到上一章末页、书架封面补全、页面紧凑化、更新改为选择式确认、目录与正文缓存加速、底部章节切换按钮、我的页精简 |
| v1.5.5 | 2026-12-01 | 阅读器 8 项体验修复：左右点击/滑动翻页、返回箭头与菜单同步、底部菜单仅文字、页码常显、点击任意处收菜单、返回上一层级、书架三列自适应、章页级进度续读；正文两端对齐 |
| v1.5.4 | 2026-12-01 | 修复 Android CapacitorHttp base64 未解码导致分类/搜索空列表；书架设置迁移强制三列宫格 |
| v1.5.3 | 2026-12-01 | 书源切换到 www.sudugu520.com；阅读器改为物理分页左右翻页；检查更新自动直达平台安装包 |
| v1.5.1–1.5.2 | 2026-12-01 | 阅读记录去重、退出加书架提示、返回箭头、宫格三列、搜索原地输入、iOS 安全区与 UI 修正 |
| v1.5.0 | 2026-11-30 | 三 Tab 重构、线上更新、应用改名「读书」与新图标、书源中转服务 |
<!-- CHANGELOG:END -->

## 维护约定：每次发版必须同步本页

GitHub 仓库首页展示的就是本文件。每次迭代按以下顺序执行，缺少任一步 `npm run build` 会直接失败：

```bash
# 1. 修改 src/update.ts 中的 APP_VERSION（按 1.5.1 → 1.5.2 → … 递增）
# 2. 同步 README 版本、下载直链与版本记录，并同步 package.json version
npm run readme:sync -- --notes "本版变更说明"
# 3. 构建（prebuild 自动校验 README / package.json / APP_VERSION 三者一致）
npm run build
# 4. 出双端包并发布 Release 后，把 README 一并推送到 main
```

`npm run readme:sync` 会更新 `<!-- VERSION:BEGIN -->` 区块、`<!-- CHANGELOG:BEGIN -->` 表格与 `package.json` 的 `version`；`scripts/check-readme.mjs` 是 `prebuild` 钩子，版本不一致时给出修复命令并中止构建。
