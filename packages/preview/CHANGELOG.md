# @stylewx/preview

## 0.9.0

### Patch Changes

- Updated dependencies [ae54e7c]
- Updated dependencies [beb13fb]
  - @stylewx/components@0.9.0
  - @stylewx/theme@0.9.0

## 0.8.4

### Patch Changes

- Updated dependencies [833f0a7]
  - @stylewx/components@0.8.4
  - @stylewx/theme@0.8.4

## 0.8.3

### Patch Changes

- Updated dependencies [92374b4]
- Updated dependencies [fa5828a]
  - @stylewx/components@0.8.3
  - @stylewx/theme@0.8.3

## 0.8.2

### Patch Changes

- Updated dependencies [1ac64c4]
  - @stylewx/components@0.8.2
  - @stylewx/theme@0.8.2

## 0.8.1

### Patch Changes

- 308f22e: 新增版式原语 `:::bleed` / `:::screen` / `:::overlap` / `:::split` + `:::col`：铺满、叠压、色块屏、左右拼贴，
  让 Markdown 排得出海报式版面而正文仍是真文本。已在真实公众号上实测负外边距 / `z-index` / flex 权重 /
  `min-height` / 渐变底会被草稿 API 完整保留（`position` 依旧被过滤），因此实现不依赖绝对定位。
  另新增 `:::hscroll` 横向画廊：`overflow-x` + 超宽 track + `inline-block` 子项定宽，纯 CSS 可横滑（需写 `scroll` 才开，否则退化为纵向图片流）。
  轨道带 `max-width:N% !important` —— 读者端给 section 压的 `max-width:100%` 会把超宽宽度夹回去，
  第一版（flex 轨道、无 max-width）真机就是不滑；同时 core 改为保留内联 `!important`（默认会被无声抹掉）。
  同时修掉 `:::image` / `:::gallery` / `:::image-card` 在「主题给图片加描边」时宽出正文 6px 的问题（补 `box-sizing:border-box`）。
  
  另：一屏高度 `fill`（`min-height:100vh` + `100dvh`）与 `aspect`（用比例算高度，Android 真机已验）；
  `edge` 新增 `"screen"`（目标屏幕边 = 主题页边距 + 读者端 chrome），并加 `MAX_SAFE_BLEED` 上限，超出时 clamp 并报诊断；
  `screen` 新增 `skew` / `rotate`（Android 已验生效且不被裁）；新增 `:::vtext` 竖排文字组件
  （`writing-mode: vertical-rl`，Android 已验可用，已做成组件）；
  `overlap` 的 `transform` 改为在 `pull` 生效时就输出（否则会被上一屏的图片盖住）。
  iOS 均未验，两端差异未知，结论按平台分开写进 `docs/design/poster-layout.md §35.11–§35.13`。
- Updated dependencies [308f22e]
  - @stylewx/components@0.8.1
  - @stylewx/theme@0.8.1

## 0.8.0

### Patch Changes

- 0b7379f: 修一批会静默毁掉正文、或让发布静默半成功的问题，并给两处「静默」加硬拦截。
  
  **正文/渲染**
  - `publish-via-browser.mjs --theme <主题名>` 之前必崩（`homedir` 未导入，只走预设名或已保存名这条路就会 `ReferenceError`）。
  - 浏览器通道注入前把 `<pre>` 内换行焊成 `<br>`：微信编辑器保存时剥掉 `white-space`，代码块所有行会挤成一段（新增 `scripts/lib/wechat-html.mjs`）。
  - 编译器给 `pre` 兜一层 `text-align: left`：正文容器默认 `justify` 会把等宽字体长行拉出大空隙；主题显式声明则不改。
  - `/editor/api/asset/` 补 `Access-Control-Allow-Origin: *`：微信编辑保存时会用 XHR 抓外链图，跨源被拦后保存「成功」但草稿里没有内容。
  
  **硬拦截（不再静默半成功）**
  - 浏览器通道注入前先确认编辑器是空的（剔除编辑器的占位 widget），有内容就中止、不保存；注入后校对 `img`/`pre` 数量，DOM 少于源 HTML 即中止。
  - `save_article` 遇到 `%file` / `@file` 这类文件引用写法直接报错（原来会把它当正文原样落盘成垃圾文件，还报成功）。
  
  **图片管道（`prepareImage`）**
  - 唯一触发条件改成「体积超 `maxBytes`」：**不再**因为「最长边 > 1600」这个没有平台依据的常量砍像素；不超预算的图连浏览器都不起。
  - 超预算时**先保像素**：不透明的图先试原尺寸转 JPEG（质量阶梯 0.88→0.68），进预算就停；透明的留 PNG 缩像素（长边不低于 800）。
  - 压完比原图还大（截图类 PNG）就回退原图并标 `fellBack`；压到底仍超预算则标 `overBudget`（不再静默当成功）。
  - 免压通道用新增的 `readImageSize()`（PNG/GIF/JPEG/WebP 文件头解析，不启浏览器）报真宽高，不再返回 `0×0`。
  - `upload-image` 的响应体透传 `overBudget` / `fellBack` / `jpegQuality`：这三个值存在的意义就是给调用方分支用，
    只拼进 `note` 中文句子等于让人解析字符串。`overBudget` / `fellBack` 是**必填布尔值**（不再靠 `undefined` 表达「否」）。
  - `upload-image` 的原图体积提示改用上传字节计算（原来会显示「707KB → 707KB」）。
  - 破坏性变更：`PrepareImageOptions.maxEdge` 与 `quality` 已移除；`PrepareImageResult` 新增 `overBudget`。
  
  **主题库来源标记**
  - `themes.json` 新增旁挂的 `origins`（`agent` / `brand:<名字>`）；`deleteTheme` 拒绝删除品牌派生主题（`brand_apply` 会幂等补回），也拒绝删除没有标记的存量主题，除非显式 `allowUnknown`。
  - `verify-drafts.mjs` 只检查稿子里**真的存在**的组件：一头一尾都在才比对字母（只放尾图不再误报「不同字母」），没放推荐搜索就不再判它✗。
- Updated dependencies [0b7379f]
  - @stylewx/theme@0.8.0
  - @stylewx/components@0.8.0

## 0.7.2

### Patch Changes

- @stylewx/components@0.7.2
  - @stylewx/theme@0.7.2

## 0.7.1

### Patch Changes

- Updated dependencies [8ab8a0c]
  - @stylewx/components@0.7.1
  - @stylewx/theme@0.7.1

## 0.7.0

### Patch Changes

- Updated dependencies [5a626d6]
- Updated dependencies [3f68b60]
- Updated dependencies [41bda5c]
- Updated dependencies [bd3e695]
  - @stylewx/theme@0.7.0
  - @stylewx/components@0.7.0

## 0.6.0

### Patch Changes

- @stylewx/components@0.6.0
  - @stylewx/theme@0.6.0

## 0.5.0

### Minor Changes

- b71ae67: 编辑器新增四项能力，均为「补齐与主流公众号编辑器的必要差距」：
  
  - **正文图片上传**：本地图经 Chromium 规范化（等比缩放、降质，GIF 不重编）后存入本地资产库，正文可引用；发布时 `relocate` 经 `resolveLocal` 钩子解析回字节并搬运到微信素材库。此前正文只能引用 http(s) 外链。
  - **封面生成**：`renderCoverPng` 按主题色渐变 + 标题 + 品牌角标生成 900×383 封面，替代原先无文字的纯渐变兜底。
  - **深色模式预览**：模拟微信暗色页底，用真实计算样式扫描「深色文字且无任何底色」的元素；新增可选 token `pageBackgroundColor`（白名单 GRAY 档）写进根节点，未设置时不输出，预置主题不受影响。
  - **排版设置面板**：字体/字号/行高/字距/正文色/主色/页面底色；编辑器改为向 API 传递完整主题对象，支持另存为自定义主题。
  
  修复：组件库参数表未初始化、切主题不回填；顶栏结构未闭合导致主内容被吞入；「主题管理」下拉遮挡封面弹层。

### Patch Changes

- Updated dependencies [b71ae67]
  - @stylewx/theme@0.5.0
  - @stylewx/components@0.5.0

## 0.4.1

### Patch Changes

- @stylewx/components@0.4.1
  - @stylewx/theme@0.4.1

## 0.4.0

### Patch Changes

- @stylewx/components@0.4.0
  - @stylewx/theme@0.4.0
