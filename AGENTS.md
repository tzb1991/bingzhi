# AGENTS.md

本文件是项目的最高协作规范。任何 Agent 只需读本文件和相关模块的 README 即可接手，不依赖之前的对话。不确定时先问用户，不要猜。

## 项目信息
- 技术栈：后端 `node:http` + 内置 `node:sqlite`（**零后端依赖**，不用 express）；前端 React 18 + Vite 5 + react-router-dom；无 TypeScript、无 CSS 框架
- 运行环境：Node ≥ 22.5（`node:sqlite` 自 22.5 起可用）
- 目录：代码全部在 `app/`（`server/` 后端、`web/src/` 前端、`observers/` 观察器配置）
- 安装：`cd app && npm install`
- 构建：`cd app && npm run build`（产物 `app/web/dist`，被后端静态托管）
- 运行：`cd app && npm start` → http://127.0.0.1:8787；macOS 可双击根目录 `启动冰知.app`（等价于构建 + 起服务 + 开浏览器，退出 App 即停止，日志 `/tmp/bingzhi-app.log`）
- 开发：`cd app && npm run dev`（后端 8787 + vite 5173 代理 /api）
- 测试：`npm test`（`node --test`，零依赖；用例在 `server/*.test.js`，各自用临时数据目录，不碰 `app/data`）；观察器配置校验 `npm run check:observers`。CI：后端 `node --check` 全量语法检查、`npm run build`、`npm run check:observers`、`npm test`、启动后请求 `/api/bootstrap` 冒烟
- 命令行导入：`cd app && node server/import-cli.js <flomo 导出包目录>`
- 备份：启动时 + 常驻每 6 小时检查，每天最多一份，快照到项目根下 `备份/`（保留 7 天）；`BINGZHI_BACKUP_DIR` 可改位置，`BINGZHI_NO_BACKUP=1` 可关闭
- 公开面：对外只公开 `app/`、`scripts/`、根目录启动脚本与 `启动冰知.app/`、`.github/`、`docker-compose.yml`，以及根目录的 README / LICENSE / AGENTS.md / CHANGELOG / CONTRIBUTING / SECURITY；产品文档、市场研究、实验内核、真实语料、运行时数据与密钥由根 `.gitignore` 排除，**不得入库**
- 推送到公开仓库前先跑 `./scripts/check-public.sh`：查已跟踪文件里的私人数据、密钥、本机路径、超大文件与历史记录，不通过就不要 push

## 从零开始（模块索引为空时）
1. 检查项目仓库状态，未初始化先`git init`。
2. 根据产品需求给出模块划分方案，建立各模块文件夹及 README，填写本文件的「项目信息」和「模块索引」，提交 `chore: 初始化项目结构`。
3. 之后如果新需求让现有划分不合理，先向用户提出调整方案，不要自己默默重构。

## 模块
- 按能力分包：一个能力的界面、逻辑、数据、测试放在同一文件夹，不按技术层拆。
- 总被同一需求一起改的代码 = 同一模块；只是一起用到、但各自变化的 = 分开。
- 跨模块只调用对方 README 里列出的公开接口，不引用对方内部文件；需要更多能力时，先在对方模块加公开接口。
- `shared/` 是唯一的共享模块，需要时再创建；里面每一项都必须被 ≥2 个模块使用，否则移回使用它的模块。
- 出现 ≥2 次的展示内容抽成组件：只有本模块用就放本模块，跨模块用放 `shared/`。

## 文档
- 文档描述代码当前的样子：代码和对应文档在同一次提交里更新。
- 单一事实来源：每条信息只写在一处，其他地方用链接引用。
- 每个模块都有：
  - `README.md`：职责（负责什么、不负责什么）、公开接口、依赖、关键约定。
  - `CHANGELOG.md`：只记对外可见的变化，最新的在上面，按日期分组，每条以 新增 / 变更 / 修复 / 移除 开头。

## Git
- 主动提交，不需要用户提醒：每完成一个独立、可运行的小目标就提交一次，不把不相关的改动混在一起。
- 提交前运行测试/构建（如果有），失败就不提交。
- 最小改动：不顺手格式化、改名、升级依赖；发现的其他问题记下来告诉用户。
- 提交说明遵循 Conventional Commits：`<type>(<模块>): <中文说明>`，例如 `feat(order): 支持按标签筛选`。
- 用户没有要求时，不 push、不改写历史、不删分支、不提交密钥或 `.env`。

## 收尾
结束前确认：README、CHANGELOG、模块索引都已同步，测试通过，已提交。然后向用户汇报：做了什么、提交了什么、还有哪些没处理的问题。

## 模块索引
<!-- 增删或重命名模块时更新；详细信息见各模块 README -->
| 模块 | 路径 | 职责 |
|---|---|---|
| 冰知（未拆分） | `app/` | 笔记记录、标签、flomo 导入、观察器引擎、AI 洞察（视角 / 范围 / 一段判断）、翻译、导出。当前是单一模块，按能力拆分的方案待定，拆分前不动目录结构 |
