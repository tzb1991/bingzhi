# 参与

谢谢愿意花时间。这个项目最欢迎的贡献是**新的观察器配置**——不用写代码，见下面。

## 环境

- Node ≥ 22.5（`node -v`）
- 不需要数据库、不需要 Docker（可选）

```bash
cd app
npm install
npm run dev        # 后端 8787 + 前端 5173，改前端热更新
```

## 常用命令（在 `app/` 下）

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 开发模式 |
| `npm run demo` | 用示例数据启动（8788，不碰真实库） |
| `npm test` | 回归测试（`node:test`，零依赖） |
| `npm run check:observers` | 校验观察器配置 |
| `npm run build` | 构建前端 |

## 贡献一个观察器（最欢迎）

1. 复制 `app/observers/_template.json` 为 `<id>.json`
2. 改 `id` / `category` / `name` / `oneLiner` / `systemPrompt`
3. 在 `app/observers/registry.json` 里登记
4. 跑 `npm run check:observers`

字段说明和提示词必须守住的规则见 [`app/observers/README.md`](app/observers/README.md)。

判断一个观察器值不值得加，问一句：**它会不会改变用户下周的动作？** 不会就不加。

## 提交约定

- 提交信息用 Conventional Commits，中文：`feat(observer): 加一个「每周复盘」视角`
- 一个提交只做一件事
- 改代码时同步改文档：`README.md`、`CHANGELOG.md`、`AGENTS.md` / 模块 README
- **不要提交** `app/data/`（笔记、图片、库）、`.env`、API Key、真实笔记导出包。根目录 `.gitignore` 已经排除了它们

## 提交 PR 前

在 `app/` 下：

```bash
npm test
npm run check:observers
npm run build
```

在仓库根目录：

```bash
./scripts/check-public.sh   # 确认没有把私人数据带进公开仓库
```

PR 描述里写清楚：改了什么、为什么、怎么验证的。

## 这个项目不做什么

- 团队协作、共享空间、账号体系
- 富文本块编辑器（不做 Notion）
- 把笔记发布成公开页面
- 多端同步（PC 和手机连同一份库）
- 自动抓取第三方平台数据
