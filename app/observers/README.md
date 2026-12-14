# 观察器

一个观察器 = 一个视角 + 一套写法约束。配置是 JSON，**加一个不用改代码**。

## 怎么加一个

1. 复制 `_template.json`，改名为 `<id>.json`（`id` 用小写 kebab-case，比如 `weekly-review`）
2. 改里面的 `id` / `category` / `name` / `oneLiner` / `systemPrompt`
3. 在 `registry.json` 的 `observers` 里加一条（或改一条已登记的 `enabled`）
4. 跑一遍校验：`npm run check:observers`

## 字段

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 小写 kebab-case；必须和文件名一致，也必须和 registry 里的 id 一致 |
| `category` | 是 | 决策 / 灵感 / 觉察 / 回顾 |
| `name` | 是 | 界面上的名字，短一点 |
| `oneLiner` | 是 | 一句话说清这个视角看什么 |
| `systemPrompt` | 是 | 提示词本体，见下面的硬规则 |
| `enabled` | 是 | 只有 registry 里 `enabled: true` 且文件存在，才会出现在界面 |
| `defaultWindow` | 否 | `week` / `month` / `30d` / `90d` / `all` |
| `maxChars` | 否 | 单批字数上限，默认 80000；超过会自动分批 |
| `temperature` | 否 | 0–2，默认 0.3 |
| `prescan` | 否 | 目前只有 `"trigger-count"`：会分批时先全量数一遍触发源频次 |
| `triggerAxis` | 否 | 固定分类轴，给跨期对比预留 |

## `systemPrompt` 必须守住的规则

校验脚本会检查前四条关键词，缺一条就报错：

- 只说笔记里有的事，判断落到具体的人、事、时间；**不摘抄原文**、不引用编号
- 与判断相反的证据写进行文；**数据不足**就说不足，宁可写短
- **不给空泛鼓励**，不替作者宣布答案，不给建议（可以在结尾留一个提问）
- 输出连续自然语言，**不输出 Markdown**（没有标题、列表、加粗）
- 正文 400–700 字，开头第一段就给总判断

引擎会再做一次「收干净」：把模型偶尔带上的标题、编号、列表符号、加粗去掉（`cleanProse`）。但那只兜底，提示词里还是要写清楚。

## 两种内容的注册方式

`registry.json` 是界面能看到的清单；`<id>.json` 是提示词。两边都要有 `id`，并且一致。想先放着不启用：在 registry 里把 `enabled` 写成 `false`。
