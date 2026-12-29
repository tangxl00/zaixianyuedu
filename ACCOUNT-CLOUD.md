# 读书账号云端试用

[打开读书](https://reader-web-tingshu-d2gjera4688800c8e.webapps.tcloudbase.com/)。首次访问腾讯云测试域名，先阅读提示并确认访问。管理员随后在同一浏览器打开单独保存的「读书-首次创建超级管理员.url」。仅成功创建一次，务必保管密码，不要转发初始化文件。普通用户仅使用公开网址。初始化前所有普通注册都会被拒绝。

默认邀请注册。登录后在「我的 → 注册管理」生成邀请码、切换注册方式或管理账号。超级管理员负责授权管理员。书库和阅读记录仍保存在各设备的浏览器，账号云端验证不提供书库同步。不支持离线授权。体验环境与听友共享用量，定期查看 CloudBase 资源点，试用阶段建议维持邀请注册。

## 部署记录

- Web 应用 `reader-web` 使用独立子域名和目录 `/reader-web`。只上传客户端构建结果，不上传服务端、测试数据、快捷方式或数据库。
- 账号网关 [HTTPS 服务](https://tingshu-d2gjera4688800c8e-1519991450.ap-shanghai.app.tcloudbase.com/api/accounts/session) 需要读书客户端请求头。仅 `/api/accounts` 透传到事件函数 `reader-auth`，Node.js 24.11，512 MB，15 秒。函数在运行环境内使用 SDK，浏览器只允许指定 Web 来源跨域携带 Cookie。浏览器会话 Cookie 仅发往账号路径，带 HttpOnly、Secure 和 SameSite=Strict。迁移域名须一起核对同站策略。
- 文档集合 `reader_accounts` 为 ADMINONLY。初始 settings 文档仅有邀请模式和一次性凭据摘要，创建首位超级管理员后用 owner 字段替换摘要。用户、用户名索引、邀请码和操作日志分别存储。会话、邀请码只存摘要。通过事务完成注册、名额扣减及权限变化。不要重置 settings，也不要对线上身份记录运行初始化或测试。
- 早期创建失败的 `reader-accounts` 未绑定任何网关，后续更新对象仅为 `reader-auth`。无需修改听友函数、路由、数据或全局登录设置。
- 使用项目依赖和 `cloudfunctions/reader-auth/package.json` 中固定版本的 SDK，在仓库根目录执行 `node scripts/bundle-reader-auth.cjs <空的输出父目录>`。上传输出的 reader-auth 目录，关闭云端安装依赖。Web 构建时设 `VITE_READER_ACCOUNT_URL=https://tingshu-d2gjera4688800c8e-1519991450.ap-shanghai.app.tcloudbase.com` 后执行 `npm run build`。本机 HTTP 预览使用本机接口，测试命令 `npm run test:accounts`。原生发布另按仓库双端发布要求进行。
- 回退优先使用读书应用的上一可用版本和对应事件函数包，保留集合。不要覆盖共享环境的根路径。
