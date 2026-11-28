# 冰知 · v1

个人卡片笔记 + 洞察观察器。记录像 flomo 一样轻，回看有结论、每条结论可点回原文。

## 怎么跑

**双击项目根目录的 `bingzhi.command`**（macOS）。第一次会自动装依赖、构建前端，然后打开 http://127.0.0.1:8787

命令行也可以：

```bash
cd app
npm install       # 第一次
npm run build     # 前端改了之后
npm start         # 启动，浏览器开 127.0.0.1:8787
```

开发模式（改前端自动热更新）：

```bash
npm run dev       # 后端 8787 + vite 5173（5173 已代理 /api）
```

需要 Node ≥ 22.5（用了内置的 `node:sqlite`，所以后端零依赖）。

## 目录

```
app/
├── server/                 后端（纯 node:http + node:sqlite，无框架无依赖）
│   ├── index.js            入口：静态资源 + API + 图片
│   ├── api.js              全部接口路由
│   ├── db.js               建表、设置、标签统计、回收站清理
│   ├── flomo.js            flomo 导出包解析与导入（含幂等去重、批次回滚）
│   ├── observers.js        观察器引擎：上下文组装 / 增量指令 / 引用校验 / 落库
│   ├── deepseek.js         DeepSeek 调用（流式 + 一次性 + 连通性/余额）
│   ├── text.js             标签、引用、观察条目的解析与校验
│   ├── reparse.js          改了解析规则后，重解析历史报告（不花钱）
│   ├── import-cli.js       命令行导入，不开界面也能建库
│   ├── backup.js           每日备份到 ~/Documents/冰知备份（保留 7 天）
│   └── dev.js              开发模式（同时起前后端）
├── observers/              观察器配置（加一份 json 就多一个视角）
│   ├── registry.json       全部 13 个观察器的登记表（enabled 决定是否出现）
│   ├── decision-dilemma.json   纠结清单（启用）
│   └── emotion-triggers.json   情绪触发源（启用）
├── web/                    前端（React + Vite）
│   └── src/
│       ├── App.jsx         外壳 + 侧栏（全部/未分类/标签树/观察台/报告…）
│       ├── api.js          接口封装 + SSE
│       ├── ui.jsx          toast / 抽屉 / 行内 markdown / 富文本白名单
│       └── pages/          Stream / Observe / Report / Reports / ImportPage / Trash / Settings / Setup
└── data/                   运行时数据（不是代码）
    ├── bingzhi.db          SQLite 库
    └── images/<noteId>/    图片按笔记分目录
```

`data/` 整个拷走就是备份。也可以在设置页导出全库 JSON / 全量 Markdown。

## 数据与备份

每次启动（当天第一次）自动把数据快照到 `~/Documents/冰知备份/bingzhi-YYYY-MM-DD/`，保留最近 7 天，超期自动清理。库里用 `VACUUM INTO` 生成一致快照，不是直接拷正在写的 `.db`。

- 关掉：启动前设 `BINGZHI_NO_BACKUP=1`
- 恢复：把备份目录里的 `bingzhi.db` 和 `images/` 覆盖回 `app/data/`（先关掉服务）
- 备份里含设置项（包括 API Key），只存在本机，不要外发

## 加一个观察器

1. 复制 `observers/decision-dilemma.json`，改 `id` / `category` / `name` / `oneLiner` / `systemPrompt` / `defaultFocusTags`。
2. 在 `observers/registry.json` 里把对应的 `enabled` 改成 `true`（同一个 id 已经有登记项，改它就行）。

不改一行代码。`systemPrompt` 必须保留三段硬规则，否则结论会退化成废话：

- 每组必须有 `**角度**`、`**结论**`（≤40 字，「什么情境 → 什么反应」）、≥3 条带 `[编号]` 的证据、`**反例**`、`**自检**`
- 反例推翻结论时必须改写结论，不许原样保留
- 超过三分之一的例子是「模式失效」时，必须写成「你希望做到 X 但多数没做到」，不许把愿望写成事实

引擎会做结构检查（缺结论句、证据不足、无自检都会记为结构问题），并校验每个 `[N]` 编号与引用片段是否真在原文里，非法编号直接丢弃。

## 几条不能改坏的口径

| 口径 | 原因 |
| --- | --- |
| 标签计数分「本级」和「分支」两个数 | 真实数据里 `个人成长` 本级 39 条、含子级 184 条，只显示一个数必然自相矛盾 |
| 必须保留「未分类」入口 | 510 条里有 109 条没标签（21.4%），它是主视图之一 |
| 报告头显示「实际覆盖期」而不是窗口名 | 标签聚焦会让「全部时间」实际只到三个月前，这是最伤信任的一类错误 |
| `minNotes` 不达标就不出报告 | 样本不足时生成结论是幻觉的温床 |
| 超过 8 万字直接拦住 | 单次上下文装不下，发出去只会被截断；分批归纳属第二批 |
| 角度名由模型给出并要求原样复用 | 中文短句的字面相似度不可用（同角度 0.09 / 异角度 0.04），只能精确匹配 |

## 已知边界

- 图片只存不读（DeepSeek 无视觉能力），报告会注明本次未含图片。OCR 属第二批。
- 全库分析（21.4 万字）装不下，需要 map-reduce，属第二批；v1 上限 8 万字 / 单次。
- 跨期对比（"我变了吗"）只有 prototype 里的实验实现，v1 未接界面。
- 链接抓取是后台补标题摘要，抓不到就保持纯文本，不算失败。
- 单用户本地应用，没有账号体系，默认只监听本机。
