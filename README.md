# 冰知 · Bingzhi

<img src="app/web/public/icons/icon-192.png" width="64" alt="冰知">

**个人卡片笔记 + AI 洞察。**

记录像 flomo 一样轻；选一个视角跑一次，得到一段读得下去、落到具体事上的判断。

跑在你自己的机器上 · 单用户 · 一个访问密码 · 没有账号体系、没有遥测、没有云同步

> A local-first card-notes app with AI "observers" that read a whole time window and write one grounded judgment — not a summary. Chinese-first; UI and docs are in Chinese.

---

## 它和「让 AI 总结我的笔记」不一样

大多数 AI 笔记工具给你一段流畅的空话。这个项目的全部设计都在对抗这件事：

| | 普通 AI 总结 | 冰知 · AI 洞察 |
| --- | --- | --- |
| 写法 | 正确的废话，或分点罗列 | 一段 400–700 字的判断：先给总判断，再落到具体的人、事、时间 |
| 反面 | 只讲支持结论的话 | 例外与反证写进行文；多数证据指向反面时必须改写判断，不许硬撑 |
| 样本不足 | 照样生成一篇漂亮报告 | 范围里一条笔记都没有就不跑；只要有一条就照实写，证据不够会在正文里说 |
| 时间口径 | 写「全部时间」 | 显示**实际覆盖期**（标签聚焦会让「全部时间」实际只到三个月前，这是最伤信任的一类错误） |
| 重复 | 每次都是新的一批车轱辘话 | 带此前写过的判断做增量：要么更深一层，要么指出它站不住，不许换个说法重写 |
| 原文 | 摘抄一堆句子让你自己拼 | 不展示被分析的笔记，正文里也没有编号和引用 |

## 30 秒看效果

不用 API Key，也不用先准备笔记：

```bash
cd app && npm install
npm run demo      # → http://127.0.0.1:8788
```

它会生成 47 条示例笔记和 1 份示例洞察（标了「演示数据」）。写在 `app/.demo/`，和你的真实笔记库互不干扰。

## 快速开始

前置条件：**Node.js ≥ 22.5**（用了内置的 `node:sqlite`，所以后端零依赖）。`node -v` 检查一下。

```bash
cd app
npm install
npm run build
npm start          # http://127.0.0.1:8787
```

macOS 用户还可以：

- 双击 `安装常驻.command`：构建并装成开机自启的常驻服务（挂了自动拉起、关终端不影响）
- 之后双击 `bingzhi.command` 或 `启动冰知.app` 打开界面
- 改代码时双击 `自动重启.command`：保存即重建并重启

想跑 AI 洞察：在「设置」里填一个 [DeepSeek](https://platform.deepseek.com) API Key。**不填也能记笔记、搜索、回顾、统计**；Key 只存在本机数据库里。

想搬旧笔记：设置页或「导入」页填 [flomo](https://flomoapp.com) 导出包解压后的目录，先解析预览再确认。重复导入安全，已存在的会跳过，不覆盖你后来的修改。

## Docker

```bash
BINGZHI_PASSWORD='你的密码' docker compose up -d
```

打开 `http://127.0.0.1:8787`（或服务器地址），用刚设的密码登录。数据挂在项目根目录的 `./data`，容器删了数据还在。

镜像里没有 `node_modules`——后端零依赖，只拷 `server/`、`observers/` 和构建好的 `web/dist/`。

## 功能

**记**
- 卡片笔记，无标题、直接写
- 层级标签 `#个人成长/理财`，最多三层，输入时补全
- 图片粘贴/上传、链接抓标题摘要（抓不到就留纯文本）
- 草稿自动保存（localStorage），编辑有 20 版历史可回退
- 笔记之间可手动关联（`@` 唤起），删除进回收站保留 30 天

**回看**
- 全文搜索（⌘K / Ctrl+K），正文和标签一起搜，可按标签、时间范围收窄
- 回顾页：每天一组旧笔记、往年今日、最近一条洞察
- 统计：记录天数、连续天数、365 天热力图、标签分布

**洞察**
- 2 个启用中的观察器「纠结清单」「情绪触发源」，另 11 个已登记、可自行开启
- 选视角 → 选时间范围 + 标签 → 生成一段判断；生成任务挂在服务进程里，切页、刷新、断线都不中断
- 读完可以判一档（说中了 / 早知道 / 说得不对），判定会写进下一次生成
- 结果进「历史洞察」，可改名、导出 Markdown、换范围重跑
- 范围读不完会自动分批读完再合成一份

**迁移与备份**
- flomo 导入：幂等去重，批次可回滚
- 整库导出 JSON / 全量 Markdown
- 每天一份自动快照（保留 7 天，`VACUUM INTO` 一致快照）

## 加一个观察器（不用改代码）

「观察器」是一个视角 + 一套写法约束。加一个 = 加一份 JSON + 改一个开关：

1. 复制 `app/observers/_template.json` 为 `<id>.json`
2. 改 `id` / `category` / `name` / `oneLiner` / `systemPrompt`
3. 在 `app/observers/registry.json` 里登记，把 `enabled` 改成 `true`
4. `npm run check:observers` 校验

字段说明和提示词必须守住的规则见 [`app/observers/README.md`](app/observers/README.md)。

引擎只把模型偶尔带上的编号、标题、列表符号收干净，不再校验引用——正文本来就不展示原文。

欢迎 PR 新的观察器配置——这是本项目最适合协作的地方。

## 数据与隐私

| 什么数据 | 存在哪 | 什么时候离开这台机器 |
| --- | --- | --- |
| 笔记、标签、图片、洞察 | 本地 `app/data/`（SQLite + 图片目录） | 只有你点「开始分析」或「译成英文」时，把**你选定的那段范围**的笔记正文发给 DeepSeek |
| API Key | 本地数据库 | 只用于请求 DeepSeek 接口 |
| 其它一切 | —— | 不发送。没有账号、没有遥测、没有埋点、没有云同步 |

访问控制只有两档：

- **没设密码**：只有本机能打开（非本机来源一律 403）
- **设了密码**：所有来源都要登录，Cookie 30 天

密码用 scrypt 哈希存在本地库里，接口和图片都受保护；健康检查对非本机只回 `ok` 和运行时长。

整个 `app/data/` 拷走就是完整备份——注意备份里也包含 API Key，别外发。

## 部署与多端

一台服务就是一份库，PC 和手机连的是同一个服务（不做多端同步）。

**手机 / 外网访问**：先在「设置 → 访问」设一个密码，然后：

- 同一个 WiFi：设置页会列出手机要输的地址
- 不在同一个 WiFi：电脑和手机各装一次 Tailscale（或 ZeroTier）并登录同一账号，用它给的地址打开
- 手机浏览器「添加到主屏幕」，PWA 全屏运行
- 电脑不能常开时，把服务放到一台常开的机器或云服务器上

**环境变量**：

| 变量 | 作用 |
| --- | --- |
| `BINGZHI_PORT` | 端口，默认 8787 |
| `BINGZHI_DATA_DIR` | 库和图片放哪，默认 `app/data/` |
| `BINGZHI_PASSWORD` | 首次启动时设一次访问密码，已设过就跳过 |
| `BINGZHI_BACKUP_DIR` | 备份目录 |
| `BINGZHI_NO_BACKUP` | 设为 1 关掉自动备份 |

**忘了密码、或者手边没有浏览器**：

```bash
cd app
node server/set-password.js          # 交互输入，不回显
node server/set-password.js --clear  # 关掉密码，回到只允许本机
```

**公网访问**：前面加一层反向代理（Caddy / Nginx）做 HTTPS；`X-Forwarded-Proto: https` 会被识别，Cookie 自动带 `Secure`。

## 技术栈

- 后端：`node:http` + 内置 `node:sqlite`，**零依赖**，没有框架
- 前端：React 18 + Vite 5 + react-router-dom，无 TypeScript、无 CSS 框架
- 测试：`npm test`（`node:test`，零依赖）；观察器校验：`npm run check:observers`
- 视觉：暖灰纸 + 黑墨 + 单一金盏黄，规范在 [`app/design/DESIGN.md`](app/design/DESIGN.md)

更多实现细节（接口、口径、数据表）见 [`app/README.md`](app/README.md)。

## 已知边界

- **图片只存不读**：DeepSeek 无视觉能力，报告会注明本次未含图片；OCR 属后续
- **单次上下文有上限**：一次读不完会自动分批读完再合成；范围特别大时时间和费用明显上升
- **不做跨期对比**：「我变了吗」只有实验代码，未接界面
- **链接只抓标题摘要**：抓不到就保持纯文本，不算失败
- **单用户**：只有一个访问密码，没有账号体系；PC 和手机连同一份库，不做多端同步

## 参与

- 贡献代码或观察器：[CONTRIBUTING.md](CONTRIBUTING.md)
- 报告安全问题：[SECURITY.md](SECURITY.md)
- 项目约定：[AGENTS.md](AGENTS.md)

## License

[MIT](LICENSE)
