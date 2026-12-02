# 编辑器与预览（§9、§12–§13、§17–§18、§24–§25）

编辑器界面与主题库、HTML 回导闭环、同步滚动、组件库页、Mermaid 出图、另存为。
上层：[设计说明索引](../DESIGN.md)。

## 9. 本地 Web 编辑器与主题库（WeMD 风格）

**主题库（复用 AI 主题）**
- `@stylewx/service/theme-store.ts` 把自定义 / AI 生成主题持久化到用户级 `~/.stylewx/themes.json`
  （可用环境变量 `STYLEWX_THEMES_PATH` 覆盖）。仅允许出现在 service 层，因用到 Node fs；core/theme/validator 保持同构。
- 文件形状是 `{ themes: [...], origins: { 主题名: 来源 } }`。`origins` 是**旁挂表**，不塞进主题对象：
  主题会经 `export_theme` / 品牌包 / `validateTheme` 往返，多一个非 schema 字段就会被剥掉或被 schema 拒。
  来源取值 `agent`（默认）与 `brand:<品牌名>`（品牌派生）；存量文件没有这张表 → 视为**未知**。
- `deleteTheme` 两道门：`brand:` 开头的拒删（`brand_apply` 会幂等补回，删了会「复活」）；来历未知的也拒删，
  除非显式传 `allowUnknown`。代价是：旧版本写入的主题不能直接删，要么手动编辑 themes.json（先备份），要么传这个开关。
- `list_themes` 自动合并「预置 + 已存」主题（按名去重，预置优先）；`resolveTheme` 也能按**已存主题名**解析。
- MCP 新增工具：`save_theme`（保存主题）、`list_saved_themes`（列出已存）、`export_theme`（导出完整 JSON 复用/分享）；
  `generate_theme` 增加 `save` 选项（AI 生成后直接存档）。

**本地 Web 编辑器**
- `stylewx --transport http` 时，除 `/mcp` 外还提供：
  - `GET /editor` —— 单页编辑器（`apps/mcp-server/editor.html`，零依赖 HTML/JS，布局参考 WeMD：左侧 Markdown 编辑、主题面板、右侧 390px 实时预览）。
  - `GET /editor/api/themes`、`POST /editor/api/render`、`/generate`、`/savetheme`、`/validate`、`/publish`、`GET /editor/api/export`、
    `GET /editor/api/palette`（内置组件目录，见 §17）等 JSON 端点（复用同一编排与依赖注入）。
- 交互：写 Markdown → 选/生成/保存主题 → 实时预览 → 校验 → 复制 HTML / 复制到公众号 / 一键发布草稿箱。
- 还提供：`POST /editor/api/optimize`（AI 优化正文，需 LLM）；「图床设置」开关控制发布时是否把外链图搬运到微信素材库（`publisher.publishDraft` 的 `relocate` 参数）。
- `LlmClient.completeText` 对 Responses 端点需带 `text: { format: { type: 'text' } }`，否则取不到 `output_text`（AI 优化也因此可跑通）。

**错误可读性**
- `asServiceError` 能识别已符合 `{ error: { code, message, hint } }` 形状的对象并原样保留，避免被 `String` 成 `[object Object]` 掩盖真实原因。

### 9.1 图片管道：体积超预算才动手，像素优先

`POST /editor/api/upload-image` → `prepareImage`（`@stylewx/preview`）**只有一条触发条件**：
上传字节超过 `maxBytes`（900KB）。不超就一字节不动，**连浏览器都不起**（宽高从文件头读）。

执行顺序（每步都以「进预算即停」为准，永不先缩像素）：

1. **字节 ≤ 900KB** → 原样返回，`width/height` 由 `readImageSize()` 从文件头解析（PNG/GIF/JPEG/WebP）。
2. **探测 alpha**（`browserHasAlpha`，缩到 64px 再扫）：有透明像素 → 只能留在 PNG；
   全不透明 → 可以转 JPEG。宁可误判成「有透明」，也不能把透明底压成黑块。
3. **保像素**：不透明的图用**原尺寸**转 JPEG，质量阶梯 `0.88 → 0.84 → 0.80 → 0.76 → 0.72 → 0.68`。
4. **缩像素**（仅当上一步全部超预算）：逐档 ×0.8，长边不低于 800。
5. **压完比原图大** → 回退原图并标 `fellBack`（掉像素换更大文件是纯亏）。
6. **压到底仍超预算** → 标 `overBudget`，`note` 写「仍超预算，已压到可用最小」。**不是成功**。

**为什么砍掉「最长边 > 1600 就缩」**：`1600` 在仓库文档里找不到任何平台依据，
实测只是把 707KB 的取证截图砍成 922×1024。截图的价值就是像素 —— 786 宽的表头在手机上认不出字，
文件小一半也没意义。真要做像素上限，先查到平台依据再单独加，别和体积预算混成一个常量。

**为什么阶梯一路探到 0.68**：实测同一张 2400×2667 满屏小字截图，q0.76 是 1351KB、q0.68 仍超；
而更接近真实 UI 截图的「稀疏大字」在 q0.72 就能全尺寸进预算。只探到 0.76 会因为十几 KB 把 2400 砍到 1920（丢 36% 像素）。

**踩过的坑（改这块必看）**：`canvas.toDataURL(type, quality)` 的 quality 是 **0–1**，不是 0–100。
按 0–100 传 `82` 会被钳到 `1`（= 最高质量），于是每一档都压不下来、永远掉进缩像素分支 —— 而且**不报错**。

**两个已知边界（有意为之，不是待办）**：

- `readImageSize()` 报**原始像素**，不处理 EXIF orientation（5–8 会让手机直出照片看起来"宽高反了"）。
  截图不受影响；要支持就得做方向校正，而那属于渲染层的事，不该混进体积管道。
- **透明图只剩 PNG 缩像素一条杠杆**，结构复杂的透明图可能**永远进不了预算**（实测：随机 alpha 的
  2400×2667 缩到 870×870 仍有 2.2MB，只能报 `overBudget`）。正确的出路是加一个**显式 opt-in**
  「铺白底转 JPEG」，**默认不开**——默认把透明压成白底是静默改变图片语义。

**响应体必须透传 `overBudget` / `fellBack` / `jpegQuality`**：它们存在的意义就是给调用方分支用，
只拼进 `note` 的中文句子等于让人去解析字符串（实测就有人不得不这么做）。三者里前两个是**必填布尔值**，
不用 `undefined` 表达「否」——「不知道」和「否」是两个不同的事实。

**回归合同在 `prepare-image.test.ts`**：用带种子的生成器现场造样本（不提交二进制），
断言的是不变量（宽高不变 / 进预算 / 走 JPEG / 质量在阶梯区间 / `overBudget=false`），不写精确字节数——
编码器实现、Node 版本、subsampling 默认值任一个变化都会让字节数漂几百 KB。样本还要先断言「确实超预算」，
否则用例根本没走到该分支（踩过：样本比阈值差 1.5KB 就走了免压通道）。

**测试构造提醒**：验证超预算分支需要 >900KB 的样本，真截图（大片平色 + 文字）往往压不到那么大，
所以验证脚本里会加一条**噪点带**把体积顶上去。看到「1675KB 的图被压到 634KB」不要以为阈值定得太松 ——
噪点带是构造出来的，真实截图的压缩率要高得多。

## 12. HTML 反向导入（可编辑闭环）

**问题**：渲染产物是 HTML，编辑器只认 Markdown。用户手里只剩 `.html` 时无法继续改。

**关键实测**：微信 `draft/add → draft/get` **完整保留 `data-*` 属性**（含 SVG 元素）。
（脚本：`apps/mcp-server/scripts/probe-wechat-data-attrs.mjs`）

**方案**：渲染时在组件根元素写入机器可读标记，导入时据此精确还原，而不是猜。

- `data-swx` = 组件名；`data-swx-props` = URL 编码的参数；`data-swx-body` = Markdown 正文容器。
- 结构化正文（时间线 / 步骤 / 对比表 / 图库 / 轮播 / 点击展开 / 单图）额外把原始正文写进 `data-swx-src`，
  导入时直接取用——DOM 还原对 `- 2023 | 启动` 这类结构化文本会失真。
- 标记注入集中在 `renderComponent()`（对返回结果的首个元素打标），因此每个组件渲染器无需各自改动。

**冒号分配**：导入时先预扫描整棵树的组件最大嵌套层数，再按 `colons = 3 + (maxDepth - depth - 1)`
分配，保证「外层冒号更多」的语法约定在任意嵌套深度下都成立。

**降级**：没有标记的 HTML 退化为普通 HTML→Markdown；无法映射的标签原样保留为 HTML，不丢内容。
SVG 属性还原时用白名单保持驼峰（`viewBox` / `preserveAspectRatio`），其余属性才连字符化，
否则会产出 `view-box` 这种非法属性。

**验证**：`verify-html-roundtrip.mjs`（本地）与 `verify-wechat-showcase.mjs`（真实微信）双重往返：
示例文章 21/21 组件标记一致、纯文本一致；从微信取回的 HTML 回导后 16/16 组件类型全部还原。

## 13. 编辑器左右栏同步滚动

实测两个栏目的滚动容器并不相同：左侧是 `<textarea>` 自身滚动，
右侧 `.preview-wrap` 不滚（600/600），**真正滚动的是 iframe 内部文档**（4346 > 560）。
因此同步必须同时处理「textarea.scrollTop」与「iframe.contentWindow.scrollY」两种目标。

实现（`apps/mcp-server/editor.html`）：

- 按**滚动比例**映射：`ratio = top / (scrollHeight - clientHeight)`，再乘目标栏的可滚动高度。
- `syncLock` 标志 + `requestAnimationFrame` 节流，避免双向回环与抖动。
- iframe 每次 `srcdoc` 重新渲染都会换掉内部 window，因此 `load` 时重新绑定 scroll 监听；
  同时按左栏当前比例恢复右侧位置，避免「一打字预览就跳回顶部」。
- 预览头提供「同步滚动」开关，偏好写入 `localStorage`（`mp-sync-scroll`），默认开启。

验证：`packages/preview/scripts/test-editor-sync-scroll.mjs`
——左→右 50% 与右→左 85% 的比例误差均为 0.000，关闭后互不联动，重新渲染后仍保持一致。

## 17. 自定义组件在编辑器里可见（打通 agent 与人的汇合点）

### 问题

自定义组件定义后存进了 `~/.stylewx/components.json`，MCP 侧 `list_components` 也能查到，
但编辑器的「富组件」面板是一份**写死在 `editor.html` 里的 22 项静态数组**——
人在编辑器里既看不到 agent 定义的组件，也不知道自己有哪些可用。两条链路是断开的。

### 改法

**不把内置列表搬到后端**：编辑器手写的组件片段带中文标签和贴心的占位值
（「封面头图」「整篇画布（包裹全文）」），比自动生成的 `:::cover{...}` 更好用。
所以只让**自定义组件**走后端：

```
GET  /editor/api/components          → { components: [...本地自定义组件] }
POST /editor/api/delete-component    → { name }
```

编辑器打开面板时实时拉取，拼成「内置 + 我的组件分组」。
自定义组件项由 `defaults` 预填参数，并在面板里直接带一个 `×` 删除（删除不需要回 MCP 工具）。

### 17.1 内置那份也改成生成（这次的转向）

上面「不把内置列表搬到后端」的结论在**组件数还只有 22 个**时成立：手抄能全，中文标签也确实好读。
它后来破了两个口子：

1. **九个版式原语一条都不在面板里**（`:::bleed` / `:::screen` / `:::overlap` / `:::vtext` /
   `:::fold` / `:::hero` / `:::hscroll` / `:::split` / `:::col`，见 `poster-layout.md §35`）。
   它们是「先搭版面再放内容」的入口，人却只能在 Markdown 面板里**手打参数名**。
2. 手抄件混进过一次 `tone=\"danger\"`（单引号字符串里多余的转义）——
   求值后其实不掉反斜杠，但这种「靠人眼看引号」的错误每加一条就重赌一次。

现在内置那份由服务端从 `packages/components/src/catalog.ts` 生成：

```
GET  /editor/api/palette  → { categories: [{key,label}], components: [{name,category,categoryLabel,summary,example,selectText}] }
```

- `example` 就是 catalog 里的示例（可直接插入正文），`selectText` 是示例里第一个
  `key="value"` 的值 —— 插入后**自动选中**它（图片地址、标题），落地就能改。
- 面板按 `category` 分组（图片 / 结构 / 装饰 / 交互 / 文章级 + 我的组件），组名与 summary
  也由服务端给，前端不再抄一份「分类 → 中文」映射。
- **代价**：面板行变成 `screen` + 摘要截断，丢掉「封面头图」那类手写中文标签。
  换来的是「加组件只改 catalog，刷新即见」。
- `/editor/api/components` 语义不动（专指我的组件），两件事别合并。

防线（缺一条就会慢慢退回手抄）：
- `editor-palette.test.ts` 断言目录**含全部 catalog 组件**，且每条 `example` 真渲染**无诊断**
  （参数名写错在这里红，靠 §22.10 的未知参数诊断）；
- `pnpm brand:check` 里 `check-editor.mjs` 第 9 组：`editor.html` **不得再出现**手抄的
  `insertBlock(':::名字…')`（只放行 mermaid 图型骨架），且必须调用 `/editor/api/palette`。

### 为什么值得单独做

这是「agent 生成 → 人微调」闭环里最容易漏掉的一环：agent 造了组件，人却看不见。
修好之后，人的**可调范围**从「内置若干」扩到了「内置 + agent 造的任意组件」，
而且新增组件**刷新即见**（每次打开面板都重新拉取，无需重启）。

### 顺带修的一个控制台报错

清空编辑器后仍会去打 `/editor/api/render`，后端对空 markdown 返回 400，
控制台白刷一条错误。已在前端加空文档短路。

## 18. 编辑器「组件库」预览页

### 为什么需要

在此之前，编辑器只有「富组件」插入面板——一串文字条目，**看不到渲染效果**。
agent 造了自定义组件、主题改了几个 token，人都得先插进正文才知道长什么样。

### 做法

**一次请求渲染全部**：新增 `POST /editor/api/component-previews { theme }`，
服务端用当前主题把每个组件的示例 Markdown 渲染一遍，一次性返回
`{ name, origin, summary, slots, sample, html, diagnostics }[]`。
客户端不再逐个请求（三十多个组件逐个渲染会很慢）。

示例 Markdown 的来源：
- 内置组件用 `COMPONENT_CATALOG[].example`（组件目录里的权威示例，已有测试保证每个示例
  都能解析成对应组件）
- 自定义组件用 `defaults` 预填参数 + 两行示例正文（兼容 `{{#each body}}` 的 `this.0`/`this.1`）

**渲染隔离**：每个预览放在独立 iframe（`sandbox="allow-same-origin"`）里，
组件的内联样式不会污染编辑器界面，主题切换后重开即刷新。

**页内交互**：左侧可搜索列表（内置/自定义分组），右侧 390px 预览 + 可定制部位提示 +
示例源码（可复制）+ 「插入到正文」。「富组件」面板顶部也放了入口。

### 验证

`test-editor-component-library.mjs`（Playwright）：入口可见、内置组件全在且分组正确、
默认渲染非空且带内联样式、切到 gallery 有 flex 布局、搜索命中 2 条、插入后正文含该组件、0 控制台报错。

### 18.1 踩过的坑：CSS 优先级被基础样式覆盖

第一版预览页出来是「弹窗只有 420px 宽、右侧内容被裁」——因为 `.comp-modal` / `.comp-body`
写在了样式表**前面**（第 40 行），而基础样式 `.modal{width:420px}` / `.modal-body{max-height:60vh}` 在
**后面**（第 147 行）。同样是单类选择器，**后者胜出**。

改用 `.modal.comp-modal` / `.modal-body.comp-body`（特异性 0,2,0）后不再依赖书写顺序，
同时显式重置 `max-width:none` / `max-height:none` / `overflow:hidden` / `padding:0`。

教训：给既有组件加变体类时，**不要靠「写在后面」赢**——要么提高特异性，要么把变体样式放到基础样式之后。
现在 `test-editor-component-library.mjs` 会断言弹窗尺寸（≥1000px）、预览区高度（见 §18.2，现在是 ≥300px）、
`padding=0`、无裁切，`capture-hero.mjs` 也会在截组件库配图前断言弹窗真的打开了——
这类「看起来能用但被静默压扁」的问题不会再溜过去。

### 18.2 头部封顶 + 说明折叠（主人实测反馈）

**症状**：点开 `hero` 这类「长描述 + 7 个参数」的组件，头部一路撑到 595px（弹窗总共 828px），
下面的预览区只剩 **120px**，等于看不见；而且组件的实现说明（`notes`）默认摊开，
一段百来字的实现细节挡在中间。

**原因**：右侧详情栏是竖向 flex（头部 / 预览 / 示例），头部没上限，内容有多少它占多少。
`.comp-params` 自己虽然有 `max-height:min(300px,34vh)`，但头部还背着描述、部位提示、说明、按钮行。

**做法**：

1. `.comp-head` 改成「有上限、可手拖、可滚」：`max-height:50%` + `overflow:auto` + `resize:vertical`。
   原生 resize 手柄就够——不写拖拽逻辑、不引依赖（在这个 flex 列里实测能拖，拖完高度落地）。
   换组件时 `compSelect` 清掉手拖出来的 `height`：不同组件头部自然高度差很大，留着旧高度
   不是「记住偏好」，而是把新组件的内容挤成截断。
2. `.comp-head>*{flex:none}`，只让参数表被压（`flex:0 1 auto` + `min-height:88px`，它自己会滚）；
   描述 / 说明 / 按钮保持原高度——文字被压扁成裁切比滚动更难读。
3. 按钮行 `position:sticky`：头部被拖小或说明展开时，它贴在可视区底边停住，
   「插入到正文」不会被裁掉半截。
4. 预览区 `min-height:180px` 兜底。**别改成百分比**（试过 `min(400px,60%)`）：在 92vh 的小窗口里
   「头部 + 预览下限 + 示例区」会顶出弹窗，底部的示例 Markdown 被裁掉。
5. 说明改成 `<details>` 默认折叠，摘要行写「说明 · N 条」；**诊断（`warn` / `error`）不进折叠区**，
   进单独的 `#compDiags` 常显——参数名写错、模板缺参数这类问题必须一眼看见，折叠就等于丢掉。
   既没说明也没诊断时两块都不占位（不退回「空白占一行」）。

**代价**：参数表被压到 ~167px（约 3 行，内部滚动）。这是刻意的取舍：参数表本来就能滚，
被挤没的预览区不能；想要更多参数行就往上拖，上限之内的分界由人决定。

**防线**：`pnpm brand:check` 的「组件库弹窗布局」一节点名了几条不变量（头部必须有 `max-height` /
`overflow≠visible` / `resize:vertical`，预览区必须有 `min-height`，`#compNotes` 必须在 `<details>` 里
而 `#compDiags` 必须在外面）；Playwright 侧断言预览区高度、头部与预览的相对关系、说明默认收起。
预览区下限也因此从 400px 改成 300px（封顶一半后的实测值 ~339px），改的理由写在脚本注释里。

---

## 24. Mermaid 图（:::mermaid）

工具栏「Mermaid 图」插入 `:::mermaid` 源码块，正文就是 mermaid.live 同语法
（flowchart / sequence / class / state / ER / gantt / pie / mindmap / timeline / journey 十类已实测）。

**渲染架构（为什么这么绕）**：

1. `@stylewx/components` 的 mermaid 组件只渲染**占位符**（同步、无 DOM，图源码 base64url 进
   `data-swx-mermaid`；占位符必须是叶子节点，service 靠正则整块替换）。
2. `@stylewx/service` 的 renderPreview 在校验**之前**调 `inlineMermaidDiagrams`：
   交给 `@stylewx/preview` 在 Chromium 里跑**官方 mermaid**（node_modules 注入，无 CDN）→
   SVG → canvas 位图化（2x 白底 PNG）→ `saveImageAsset` 落资产库 → 替换成 `<img src="/editor/api/asset/…">`。
3. 发布时 relocate 把资产 URL 搬到微信素材库（与用户上传的截图同一条已验证通道）。
   编辑器防抖 300ms 一发渲染，靠内存缓存 + 资产文件内容寻址兜底。

**为什么必须出 PNG 而不是内联 SVG**：mermaid SVG 依赖大量 id（url(#…) / marker / clipPath），
微信剥 id（validator 的 `svg-url-ref-broken` 会直接报错），SVG 原样发到读者端必裂。

**三个实测踩到的坑**（2026-09，修的都是既有管线的 bug）：

- **`escapeAttr` 不转义 `>`**（有意为之，带引号的属性值里 `>` 合法），于是 `data-swx-src` 里的
  mermaid 箭头 `-->` 会把天真正则 `[^>]*>` 的「标签结束」提前截断。service 的占位符正则必须写成
  `(?:"[^"]*"|[^>"])*` 风格吞掉整个带引号属性。
- **`relocate.ts` 递归漏传 `resolveLocal`**：`processImages(child, client, result)` 少了第四个参数，
  导致所有嵌套在 section 里的正文图片（第 1 层起）发布时都走 HTTP 下载而不是本地资产解析。
  相对资产 URL 在 `new URL()` 直接 throw —— 也就是说**修复前用户的本地图发布时根本搬不动**。
- **multipart 结束 boundary 前缺 CRLF**：`client.uploadMaterial` 的图片分支在数据 part 后直接接
  `--boundary--`，视频分支反而有前置 `\r\n`。微信对 add_material 的文件嗅探按规范解析时
  文件尾损坏，报 40113 unsupported file type（同字节手工加 `\r\n` 直连即成功）。
  这是「上传图片偶发 40113」的根源。

**验证**：`node apps/mcp-server/scripts/probe-mermaid-wechat.mjs` —— 渲染 → 真实 draft/add →
draft/get 回读，断言 `<img src="mmbiz…">` 存活且无 `url(#` 引用（会真实写一条 [probe] 草稿，可删）。

## 25. 编辑器「另存为」：文件管理器式选位置

**两代实现，第一代有真问题**：

1. 最初用 `window.prompt` 问文件名 —— 被 Chrome 的「阻止此页面创建更多对话框」
   静默禁用后 `prompt()` 直接返回 null，前端静默退出，表现为「点了没反应」
   （而且连提示都没有）。本地 Web 应用**不要用原生对话框**做关键交互。
2. 第一版弹窗只能选文章根目录内的位置 —— 用户合理质疑：为什么不能像文件管理器
   一样选任意路径？

**现行设计（便利与安全的折中）**：

- 浏览范围 = **允许写入的根**（`writeRoots()`：文章根目录 + 用户主目录，
  可用 `STYLEWX_WRITE_ROOTS` 追加，如把文章库放其他盘）。弹窗从「此电脑」层
  （列出允许根）逐层进入，行为对齐文件管理器；上次保存位置优先打开。
- **为什么不全盘开放**：编辑器是 HTTP 服务（localhost:3777），`/editor/api/*`
  能被本机任意浏览器页面以 CSRF 方式打 —— 全盘写 = 任何网页可写启动项/SSH config。
  主目录白名单已覆盖「文章放哪都行」的常见场景，系统位置天然在主目录之外。
- `list-dir` / `make-dir` / `save-file` 三个端点共用同一道 `isInsideAnyRoot` 闸门；
  盘根符号链（`c:` → `c:\`）在前端 `joinPath`/面包屑里统一处理。

**教训**：加「目录浏览」这类能力时，浏览是只读的可以放宽，但**写入口子必须白名单**；
且白名单的默认值要覆盖 90% 的真实需求（主目录），否则用户会反过来要求全盘开放。

