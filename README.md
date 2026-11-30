# 在线阅读（zaixianyuedu）

仿 tingshu 风格的在线读书软件。内置速读谷书源，一套代码编译 **Android + iOS 双端**（不做 PC 端）。

## 技术栈

- React 18 + TypeScript + Vite（Web 内核）
- Capacitor 6（Android / iOS 原生容器）
- 内置 Legado 格式书源（`src/booksource/suduguu.json`）
- 浏览器端规则引擎（CSS / Default 规则 + 正则净化，DOMParser 解析）

## 功能

- 搜索：调用 `/i/sor.aspx`，按 GBK 编码关键词
- 发现：玄幻 / 仙侠 / 都市 / 历史 / 军事 / 科幻 / 言情 分类
- 书籍详情：书名、作者、分类、字数、简介、封面
- 目录：整本书章节列表
- 阅读器：正文排版、字号 / 行距 / 主题设置、同章分页自动拼接、章节跳转、键盘翻页
- 书架：本地持久化、阅读进度、继续阅读

## 开发

```bash
npm install
npm run dev:server   # 浏览器预览时的本地 API 代理（GBK + 跨域）
npm run dev          # 打开 http://127.0.0.1:5173
```

## 双端编译

```bash
npm run build

# Android
npx cap add android
npx cap sync android
cd android && ./gradlew assembleDebug

# iOS（需 macOS + Xcode）
npx cap add ios
npx cap sync ios
cd ios/App && xcodebuild -workspace App.xcworkspace -scheme App -configuration Debug
```

或直接使用脚本：

```bash
npm run build:android
npm run build:ios
```

## 内置书源

`suduguu.json` 为 Legado 3.x 书源数组，包含主源与 GBK 备用源。规则要点：

- 搜索参数按 GBK 编码（`charset=gbk`）
- 列表 `div.item`、详情 `.itemtxt h1 a`、目录 `#list li`、正文 `div.con`
- 翻页 `.prenext > span:last-child > a`，末页自动切换为下一章链接
