---
'@stylewx/mcp-server': patch
'@stylewx/components': patch
---

编辑器「富组件」面板改成从 catalog 生成：加组件不再需要改 `editor.html`

以前 `apps/mcp-server/editor.html` 里是一份**写死的 22 项**数组，九个版式原语
（`:::bleed` / `:::screen` / `:::overlap` / `:::vtext` / `:::fold` / `:::hero` / `:::hscroll` /
`:::split` / `:::col`）一条都不在面板里 —— 想插一屏色块或一条横滑画廊，只能在 Markdown 面板手打，
还得自己猜参数名。旁边那句注释「数量从 catalog 实时取，不写死」是错的（只有自定义组件走接口）。

- 新端点 `GET /editor/api/palette`：返回 catalog 每个组件的 `name` / `category` / `summary` /
  `example`，以及 `selectText`（示例里第一个 `key="value"` 的值）。`/editor/api/components`
  语义不动，仍专指「我的组件」。
- 面板按分组（图片 / 结构 / 装饰 / 交互 / 文章级 + 我的组件）列出全部组件，点一条插入
  catalog 的 `example`，并**选中第一个参数值**，落地就能覆盖。接口失败时只显示「我的组件」，
  不白屏。
- 顺带修 `progress` 的 catalog 示例：它带着 `tone="primary"`，而 `progress` 没有 `tone` 参数
  （新增的渲染断言直接把它报出来了）。渲染器行为、主题、发布链路都没动。

三层测试：接口层（真 HTTP，断言含全部 catalog 组件与九个版式原语、示例非空且开标签就是该组件）、
渲染层（每条 `example` 真渲染，断言**无诊断**）、入口层（起 `dist/index.js` 真进程验这条路由）。
另有 `pnpm brand:check` 新增一组防回退：`editor.html` 不得再出现手抄的 `insertBlock(':::名字…')`，
且必须调用 `/editor/api/palette`。
