# L1 兼容性样刊生成器

为 stylewx 兼容性回归生成稳定的输入用例、生产渲染 HTML 与静态诊断结果。

## 运行

```bash
pnpm install
pnpm build
node scripts/compat/cases/generate.mjs --out <目录>
```

可选 `--theme <预置主题名>`，默认 `tech-minimal`。输出目录已存在时只清理 `cases/`、`manifest.json`、`l1-report.json`，不碰其它文件。

## 目录与约定

- `manifest.json`：`{ version: 1, cases: [{ id, component, title, html, staticStatus }] }`；`html` 为相对输出目录的路径。
- `cases/<id>/input.md`：送入生产渲染的真实 Markdown（35 个组件样刊取自 `@stylewx/components` 的 `COMPONENT_CATALOG` 的 `previewPrefix + example`）。
- `cases/<id>/output.html`：`@stylewx/core` 的 `compileMarkdown` 原样输出，不改写。
- `cases/<id>/report.json`：诊断、`@stylewx/validator` 报告、样式/素材检查明细。
- `l1-report.json`：静态层完整结果，`results` 以 `id` 关联。

编号稳定：组件用例为 `component-<组件名>`，边界用例为 `edge-<短名>`；不依赖时间、随机数或目录顺序。新增用例只追加，不改旧 id。

## 状态语义

- `pass`：渲染成功，组件诊断、校验器、必需样式/标签/属性/素材、输入素材保全检查全部通过，且没有外部未加载资源。
- `warn`：无 error，但有校验器 warning / 组件诊断 warning / 外链资源未加载 / Mermaid 占位符待运行时出图等降级项。
- `fail`：渲染失败，或校验器/诊断/检查存在 error（例如缺少必需样式或素材、素材无效、输入素材丢失）。
- `untested`：保留给未执行检查的层级；L1 当前总是执行静态检查，不使用该状态。

**外链资源（http/https 等）在静态层一律记为未加载并至少 `warn`，不会判 `pass`。** 边界复杂布局使用内联 SVG `data:` 素材，静态层会解码校验；本地相对素材会核对文件存在且非空。

## 检查内容

1. 生产渲染（`@stylewx/core` `compileMarkdown`）与组件诊断；
2. `@stylewx/validator` 的 `validateHtml` 结果（error → `fail`，warning → `warn`）；
3. 文档根 `<section>` 内联主题样式、输入组件节点与输出 `data-swx` 标记数量、每个标记元素的内联 style；
4. 35 个组件的必需样式、必需标签、占位属性与必需素材类型（见 `checks.mjs`）；
5. 输入 Markdown 里的图片/`src`/`image` 素材是否全部出现在输出，以及素材加载分类（外部未加载 / 内联 data URI 解码校验 / 本地文件存在性）。

## 边界用例

`edge-complex-layout`、`edge-nested-components`、`edge-long-text`、`edge-long-token`、`edge-markdown-mix`、`edge-external-assets`。

## 范围与限制

本目录只负责 L1 静态层和样刊生成，不启动浏览器、不访问网络、不调用微信接口；浏览器/微信验证与跨层集成脚本由后续实现。Mermaid 在 core 静态编译里是占位符，真实 PNG 出图依赖 `@stylewx/service` 管线，因此 L1 标为 `warn` 并记录未完成项。
