# @stylewx/validator

## 0.9.0

### Patch Changes

- Updated dependencies [beb13fb]
  - @stylewx/theme@0.9.0

## 0.8.4

### Patch Changes

- @stylewx/theme@0.8.4

## 0.8.3

### Patch Changes

- @stylewx/theme@0.8.3

## 0.8.2

### Patch Changes

- 3e96ed5: 修两处闸门误报（真文章海报排版实测暴露的）
  
  一次真文章的海报式排版（版式原语 `:::screen` / `:::bleed` / `:::overlap` …）上，两个闸门都给出了
  错误判断。两处都是**判据对准的对象错了**，不是阈值太严 —— 所以修法是把判据指向正确对象。
  
  **validator：合法文章被判 `pass=false`。** 唯一一条 error 是 `typography-line-height`
  （「正文行高仅 0」），来源是版式原语给「只包一张图的 `<p>`」清零行高（去掉图片基线下方的缝）。
  那几段里一个字都没有，行高对空盒子没有意义。现在排版基线只判**渲染后有文本**的段落：
  判据是渲染后的文本内容，不是「有没有子元素」—— `<p><img><span></span></p>` 有子元素但没有字，
  按子元素判会漏。含文字的段落照旧报，闸门没有放松。
  
  **service：`review_article` 对海报版式是盲的。**
  
  - *层级看不见*：`hierarchy` 只读 `h1`/`h2` 的 px 字号，而主题模板的 h1 是 `1.5em`，
    66 套预置主题里 62 套因此输出 `null`。现在 `em`/`rem`/`%`/`pt` 都按主题正文字号换算成 px，
    并把 `:::screen{title-size}` / `:::vtext{size}` 这类**版面大字**纳入层级判断（新增 `posterRatio`）——
    海报的层级在版面里，不在 Markdown 标题标签上。有版面大字时不再拿 Markdown `h2` 的比值要求它 ≥1.5。
  - *把设计判成堆砌*：原来 `:::name` 一律计数，可版式原语是在**搭版面**（清单就要求至少 6 种）。
    现在 `bleed`/`screen`/`overlap`/`split`/`col`/`hscroll`/`vtext`/`fold`/`hero` 与内容组件分开计数，
    堆砌只算内容组件（`componentTypeCount` / `componentsPerKiloChar`），原语单独给
    `layoutUsage` / `layoutTypeCount`。`componentUsage` 仍给全量视图。
  
  顺带修了一个统计错误：组件统计原来用正则扫 Markdown 源码，代码块里的 `:::` 会被算成组件。
  现在用 `parseComponents()` 的 AST。
  
  反向守卫：测试里另有一篇「真的塞满 8 种内容组件」的稿子，必须照旧报两条堆砌。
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
  - @stylewx/theme@0.8.1

## 0.8.0

### Minor Changes

- 85191f3: 加排版基线闸门：schema 只管类型，管不了「合法但没法读」。
  
  `lineHeight: 0.8~4`、`fontSize` 任意长度在类型上都合法，所以只会照 schema 生成主题的模型
  能写出 `line-height: 1.1` + `font-size: 11px` —— 微信完全支持，人读不了。validator 原先
  18 条规则全是兼容性/安全/数量，一条排版规则都没有。
  
  新增四条（判据取自 36 套预置主题的实测区间，lineHeight 1.55~2.06 中位 1.7、fontSize 14~17px）：
  
  | rule | error（阻断发布） | warning |
  | --- | --- | --- |
  | `typography-line-height` | < 1.3 | < 1.5 或 > 2.2 |
  | `typography-font-size` | < 13px | < 14px 或 > 18px |
  | `typography-block-spacing` | — | < 8px |
  | `typography-letter-spacing` | — | > 0.15em |
  
  分档原则是**只有明显坏才 error**：硬拦「偏离预置区间」会把刻意的极简风（如 1.4 行距的诗体）一起误伤。
  实现上只查正文 `<p>`（h1/h2 的 1.2 紧行高是对的）、值从根节点继承、百分比/px/em 都换算成比值、
  每个 rule 最多报一次。
  
  它搭的是现成的车：`publish-via-browser.mjs` 本来就「validation.pass 不过就中止」，所以弱模型
  写坏的排版在发布那一刻就被拦住，不需要新铺管线。`generate_theme` 的提示词也补了合理区间
  （原文只写「lineHeight 数字 0.8~4」，把类型边界当成了合理值）。

### Patch Changes

- Updated dependencies [0b7379f]
  - @stylewx/theme@0.8.0

## 0.7.2

### Patch Changes

- @stylewx/theme@0.7.2

## 0.7.1

### Patch Changes

- @stylewx/theme@0.7.1

## 0.7.0

### Patch Changes

- Updated dependencies [5a626d6]
- Updated dependencies [3f68b60]
  - @stylewx/theme@0.7.0

## 0.6.0

### Patch Changes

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

## 0.4.1

### Patch Changes

- @stylewx/theme@0.4.1

## 0.4.0

### Patch Changes

- @stylewx/theme@0.4.0
