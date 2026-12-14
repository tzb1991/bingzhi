# 安全

## 这是什么样的应用

单用户、本地优先。没有注册登录、没有多租户、没有云同步。

一份数据 = 一个 SQLite 文件（`app/data/bingzhi.db`）+ 一个图片目录。

## 访问控制

两档，没有第三档：

| 状态 | 谁能进 |
| --- | --- |
| 没设密码 | 只有本机（loopback） |
| 设了密码 | 所有来源（含本机）都要登录，Cookie 30 天 |

- 密码用 scrypt 哈希存在本地库（`settings.access_password`）
- 会话用 HMAC-SHA256 签名（密钥在 `settings.session_secret`）
- 登录失败限流：同一来源 15 分钟内最多 5 次
- 会话 Cookie：`HttpOnly`、`SameSite=Lax`、30 天；HTTPS 下带 `Secure`
- 鉴权只能用 Cookie：洞察走 `EventSource`，它不支持自定义请求头

## 已知边界（请务必知道）

1. **应用本身不提供 TLS。** 通过局域网或公网用 HTTP 访问，密码和笔记在链路上是明文。请只在可信网络里用，或者前面套一层 HTTPS 反向代理（Caddy / Nginx），或者走 Tailscale / ZeroTier 这类私有网络。
2. **API Key 明文存在本地 SQLite**（`settings.deepseek_api_key`）。谁拿到 `app/data/`，就拿到 Key 和全部笔记；自动备份同样包含它。
3. **挂了反向代理就不要关密码。** 反代转发的请求可能来自 `127.0.0.1`，应用会把它当本机；只要设了密码，所有来源都会要求登录。**没设密码 + 反向代理 = 裸奔。**
4. 健康检查（`/api/health`）对非本机来源只返回 `ok`、产品名和运行时长。
5. 这是一个个人项目，没有安全审计，也不承诺响应时间。

## 报告漏洞

请使用 GitHub 的 **Private vulnerability reporting**（仓库 → Security → Advisories）提交，不要开公开 issue。请附上复现步骤和影响范围。

## 支持范围

只支持 `main` 分支和最新版本。
