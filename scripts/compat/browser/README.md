# 兼容性 · 浏览器层（L2）

用真实 Playwright 浏览器加载约定样刊，逐例记录原始截图与可测指标；不接微信账号，不代表真机通过。

## 用法

```bash
# 首次使用前安装与仓库 playwright 版本匹配的浏览器
pnpm exec playwright install chromium webkit

node scripts/compat/browser/check.mjs --sample <样刊DIR> --out <输出DIR>
```

- `--sample DIR`：含 `manifest.json` 的样刊目录；也可作为第一个位置参数，或设 `STYLEWX_COMPAT_SAMPLE`。
- `--out DIR`：输出 `browser.json`、`matrix.html`、`contact-sheet.html`、`contact-sheet.png`、`anomaly-index.md`、`anomaly-index.json` 与 `shots/<序号-id>/<视口>.png`。
- `--report-only`：有 `fail` 用例也返回 0；默认任一用例 `fail` 退出码为 1。
- 需要先构建依赖包（`pnpm build`），脚本直接从仓库根 `node_modules` 加载 `playwright`。

## 样刊约定

`<样刊DIR>/manifest.json`：

```json
{ "version": 1, "cases": [{ "id": "唯一id", "component": "分类", "title": "标题", "html": "相对路径.html", "staticStatus": "pass" }] }
```

- `html` 是相对样刊目录的路径，且真实路径不得逃出样刊目录。
- `staticStatus` 只允许 `pass` / `warn` / `fail` / `untested`，浏览器层不改它，单独计算自己的 `status`。
- 样刊 HTML 按原样加载：不包壳、不补 doctype / meta charset，编码、文档模式（quirks/standards）与资源加载结果按真实渲染记录到指标和问题里。

## 视口与产物

- Chromium：360px、412px；WebKit：375px、390px、430px。deviceScaleFactor=1，全页 PNG 原始截图；超过浏览器单图高度上限（WebKit 32767px）时保存视口原图并记录 `screenshot_truncated`，完整布局指标仍保留。
- `browser.json` 按 manifest 的 `id` 关联每条用例，包含：浏览器/Playwright/Node 版本、文档 `characterSet`/`compatMode`、每个视口的 `status`、`issues`、截图相对路径、视口与文档尺寸、横向溢出元素、裁切元素、图片加载/比例/裁切指标、CSS 背景与 SVG `<image>`/`<use>` 资源加载、SVG 统计、Mermaid 占位、平台组件占位、横滑容器滚动到最右实测值、页面纵向滚动实测值。
- `matrix.html`：中文自包含矩阵；`contact-sheet.html` / `contact-sheet.png`：全部组合的总览联系表；`anomaly-index.md` / `anomaly-index.json`：每引擎状态、跨引擎差异、异常索引与可复核原图路径。

## 判定口径

- **预期横滑**：`overflow-x:auto/scroll` 且 `scrollWidth > clientWidth` 的容器，记录在 `scrollers`（`classification: expected-hscroll`），程序化滚到最右验证可滚到底；不会因为它把内部子项排出视口而判页面溢出。
- **异常横向溢出**：页面 `scrollWidth` 超出视口且有越界盒子或文本内容（`kind: box-overflow` / `text-content-overflow`）→ `fail`。
- **已知预期**：负边距出血块（本地预览抵消读者端 chrome）与 ≤8px 的 skew/rotate 变换溢出 → `warn`，单独列出不混入异常。
- **裁切**：`overflow:hidden/clip` 且内容超出盒子；横滑轨道内属预期，文本裁切记 `fail`，非文本裁切记 `warn` 交人工判断。
- **资源**：`<img>`、CSS `background-image:url()`、SVG `<image>`/`<use>` 均检测；`example.com/org/net` 等占位外链未加载记 `warn`（`placeholder_external_unloaded`，不判通过），非占位资源未加载记 `fail`；渐变背景数据 URI 提供的内联 SVG 仍按实际加载验证。
- **未渲染/占位**：Mermaid 只有 `data-swx-mermaid` 占位文案时记 `warn`（`mermaid_unrendered`）；搜索/音乐/视频静态预览占位记 `warn`（`platform_widget_placeholder`），不冒充通过。
- **编码**：原始 HTML 含非 ASCII 但浏览器实际解码不是 UTF-8（如 WebKit 缺 `<meta charset>` 按 windows-1252）记 `fail`（`charset_mojibake`）。
- **图片**：未加载/断图 `fail`；`object-fit:fill` 比例偏差 >3% 记 `warn`；`object-fit:cover` 的比例变化视为有意裁切。
- **真机**：微信 Android / iOS / 鸿蒙始终在 `realDevice` 与矩阵中另列 `untested`，浏览器仿真不能替代真机结论。
