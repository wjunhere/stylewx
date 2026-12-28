# 兼容性 · 浏览器层（L2）

用真实 Playwright 浏览器加载约定样刊，逐例记录原始截图与可测指标；不接微信账号，不代表真机通过。

## 用法

```bash
# 首次使用前安装与仓库 playwright 版本匹配的浏览器
pnpm exec playwright install chromium webkit

node scripts/compat/browser/check.mjs --sample <样刊DIR> --out <输出DIR>
```

- `--sample DIR`：含 `manifest.json` 的样刊目录；也可作为第一个位置参数，或设 `STYLEWX_COMPAT_SAMPLE`。
- `--out DIR`：输出 `browser.json`、`matrix.html` 与 `shots/<序号-id>/<视口>.png`。
- `--report-only`：有 `fail` 用例也返回 0；默认任一用例 `fail` 退出码为 1。
- 需要先构建依赖包（`pnpm build`），脚本直接从仓库根 `node_modules` 加载 `playwright`。

## 样刊约定

`<样刊DIR>/manifest.json`：

```json
{ "version": 1, "cases": [{ "id": "唯一id", "component": "分类", "title": "标题", "html": "相对路径.html", "staticStatus": "pass" }] }
```

- `html` 是相对样刊目录的路径，且真实路径不得逃出样刊目录。
- `staticStatus` 只允许 `pass` / `warn` / `fail` / `untested`，浏览器层不改它，单独计算自己的 `status`。
- 样刊 HTML 需自带 `<meta name="viewport" content="width=device-width, initial-scale=1">`；图片等资源用相对路径或内联数据，保证离线可加载。

## 视口与产物

- Chromium：360px、412px；WebKit：375px、390px、430px。deviceScaleFactor=1，全页 PNG 原始截图。
- `browser.json` 按 manifest 的 `id` 关联每条用例，包含：浏览器/Playwright/Node 版本、每个视口的 `status`、`issues`、截图相对路径、视口与文档尺寸、横向溢出元素、裁切元素、图片加载/比例/裁切指标、横滑容器滚动到最右的实测值、页面纵向滚动实测值。
- `matrix.html`：中文自包含矩阵，可按用例查看五个视口的状态与截图原图。

## 判定口径

- **预期横滑**：`overflow-x:auto/scroll` 且 `scrollWidth > clientWidth` 的容器，记录在 `scrollers`（`classification: expected-hscroll`），程序化滚到最右验证可滚到底；不会因为它把内部子项排出视口而判页面溢出。
- **异常横向溢出**：页面 `scrollWidth` 超出视口且有越界盒子或文本内容（`kind: box-overflow` / `text-content-overflow`）→ `fail`。
- **已知预期**：负边距出血块（本地预览抵消读者端 chrome）与 ≤8px 的 skew/rotate 变换溢出 → `warn`，单独列出不混入异常。
- **裁切**：`overflow:hidden/clip` 且内容超出盒子；横滑轨道内属预期，文本裁切记 `fail`，非文本裁切记 `warn` 交人工判断。
- **图片**：未加载/断图 `fail`；`object-fit:fill` 比例偏差 >3% 记 `warn`；`object-fit:cover` 的比例变化视为有意裁切。
- **真机**：微信 Android / iOS / 鸿蒙始终在 `realDevice` 与矩阵中另列 `untested`，浏览器仿真不能替代真机结论。
