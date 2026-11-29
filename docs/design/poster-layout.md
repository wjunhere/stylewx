# 版式原语：让 Markdown 排出海报式版面（§35）

上层：[设计说明索引](../DESIGN.md)。组件**语法与清单**见 [`COMPONENTS.md`](../COMPONENTS.md)。

## 35. 版式原语（`:::bleed` / `:::screen` / `:::overlap` / `:::split` + `:::col`）

### 35.1 要解决的问题

在 0.8.x 之前，全部 26 个组件都是「文字流里的一块」：每个都自带左右内边距与上下外边距，
于是无论怎么组合，整篇永远是**一列带留白的段落**。想要「整幅图 / 全屏色块 / 块压块 / 图+文拼贴」
那种海报感，缺的不是字体和装饰，而是**摆块的能力**。

先明确**不走的路**：不做「整页设计稿切成图」。图里的字不可搜、不可选、不可改，
也不能被微信搜一搜索引 —— 这和「排版服务」是两件事。所以正文必须是真文本。

也明确**不改的东西**：不改 theme schema、不动 36 套主题、不动发布流程。
新增的只是 `@stylewx/components` 里的几个渲染器。

### 35.2 判据：什么算「排出来了」

- 图片能贴到容器两侧（不是贴在正文内框里，两边还各留 20px 白）；
- 上下两块能互相压住，中间**没有白缝**；
- 一整屏只有一个底色，标题、正文、嵌套组件都在这一屏里；
- 左右两栏能按比例分开，允许一栏压到另一栏上；
- 以上全部不依赖 `position`，且正文仍是真文本。

### 35.3 四个原语

| 原语 | 作用 | 关键参数 |
|---|---|---|
| `:::bleed` | 全幅块：去掉左右内边距，内部图片 `width:100%` 铺满 | `edge`（贴边 / 出血 px）、`pad`、`gap`、`radius`、`flush` |
| `:::screen` | 全幅色块屏：整屏一色块，上下可出血，内部可嵌套任意组件 | `variant`、`tone`/`bg`/`fg`、`pad`、`min-height`、`valign`、`eyebrow`/`title`/`subtitle` |
| `:::overlap` | 纵向叠压：负 `margin-top` + `z`，把本块压住上一块 | `pull`（`auto` = 一个块间距）、`z`、`bg`、`pad` |
| `:::split` + `:::col` | 左右拼贴：容器排成一行，列用 `span` 定权重、`pull` 允许压过去 | `gap`、`align`、`span`、`pull`、`z`、`bg`/`fg` |

两条通用规则，四个原语共享：

- **不给参数就是普通流式**。`bleed` 没有负外边距、`overlap` 的 `pull` 默认 0、
  `split` 只是 `display:flex`。因此「引进来」不会改变任何既有文章的排版。
- **比例写在列上，不写在容器上**。`:::col{span=6}` + `:::col{span=4}` = 60% / 40%，
  用 `flex: 6 1 0%` 而不是百分比宽度：百分比宽度遇到 `gap` 会溢出，权重分配不会。

### 35.4 微信端实测：哪些属性真被保留

`position` 会被草稿 API 过滤是已知事实（`theme/src/css-whitelist.ts` 的 BANNED）。
但海报式版面依赖的**负外边距、z-index、flex 权重**此前**没有实测过**，
所以先写了 `apps/mcp-server/scripts/probe-wechat-poster-css.mjs`：真实 `draft/add` → `draft/get`，
然后**逐属性**比对（不是找子串），A 段是逐项声明表，B 段用新原语渲染一小段真实版面。

实测结论（2026-11，`modern-editorial` 主题）：

| 声明 | 结果 |
|---|---|
| `margin-top:-20px` / `margin:0 0 -20px` / `margin:0 -28px` | ✅ 保留（负值原样） |
| `z-index:3` + `transform:translateZ(0)` | ✅ 保留 |
| `flex:6 1 0%` / `min-width:0` | ✅ 保留 |
| `min-height` + `display:flex` + `justify-content:center` | ✅ 保留 |
| `background-image:linear-gradient(…)` | ✅ 保留 |
| `overflow-x:auto` / `overflow:hidden` / `border-radius` | ✅ 保留 |
| `transform:scale(0.95)` | ✅ 保留 |
| `box-sizing:border-box` + `padding` | ✅ 保留 |
| `position:relative`（对照组） | ❌ **整条删除**（`top:-10px` 反而留着，但无 `position` 时无效） |

B 段真实产物：`bleed` / `screen` / `overlap` / `split` / `col` 的**全部行内声明逐条保留**，
取回正文里 `position` 出现 0 次。

→ 结论：**不用改白名单**；海报式版面用「负外边距 + `transform` 建层叠上下文 + flex 权重」就能做，
不需要绝对定位。参考的三篇公众号文章里 `position:absolute` 出现 0 次，也印证了同一点。

### 35.5 四条必须知道的实现约束（都是代价）

**① 色块里的正文不能靠继承。** 主题的 `p { color }` 会被 juice **内联到元素上**，
子元素自带 `color` 声明，继承永远输。所以 `screen`（以及带 `fg` 的 `overlap` / `col`）
在渲染后做一次 hast 遍历，把正文的字色统一改掉；**嵌套组件的子树整棵跳过**
（`:::card` 之类自带浅底配色，涂成白字就是白底白字）。
代价：一次 parse + stringify；`recolor="false"` 可关。

**② 版面格会「铺平」裸图片。** 主题的 `img {}` 同样被内联到每张图上
（例如 bauhaus 给每张图 `margin:40px auto; border:3px solid`），组件自己的行内样式盖不住它。
不处理的话，「全幅块」里得到的是一张带 40px 白边的带框小图。所以 `bleed` / `screen` / `overlap` / `col`
默认 `flush=true`：把**裸图片**（Markdown `![]()` 生成的）及其包层的外边距、描边、圆角清零。
代价与逃生口：`:::image` 组件带 `data-swx` 标记，整棵子树跳过 —— 想要圆角/图注/主题描边，
就显式写 `:::image`，或者给容器 `flush="false"`。

**③ `z-index` 对普通块无效。** 它只对定位元素和 flex/grid 子项生效。`overlap` 是普通块，
所以给了 `z` 时补一条 `transform: translateZ(0)` 建层叠上下文（实测保留）。
`col` 是 flex 子项、本来就生效，只在没开 `valign`（不改 `display`）时同样补 transform。
代价：多一个层叠上下文；不给 `z` 就完全不输出（默认输出与普通流式一致）。

**④ 横向出血只能到「我们自己的容器边」。** `edge` 的默认值取自主题声明的 `pagePadding`
（根节点上的左右内边距），用负的 `margin-left/right` 把它抵消掉。
- 主题没写 `pagePadding` 或用了 `em`/`%` 这类无法确认的值 → **不猜，退化为不出血**；
- 用了 `:::canvas` 时页边距落在画布上而不是根节点，主题值取不到 → 显式给像素：
  `:::bleed{edge="28"}`；
- 微信读者端外层还有它自己的留白，那部分**不由 CSS 控制**，我们只能贴到自己的边。

### 35.6 与既有排版的关系（margin 折叠）

`bleed` 默认 `padding:0`、没有边框，因此子块的下外边距会**穿过容器**与下方折叠 ——
这一条让「容器 margin + 子块 margin」不会叠成双倍缝。但一旦设了 `radius` / `frame`
（形成 BFC，裁切或描边），折叠就停了，于是会多出一段；`trim`（默认跟 `clip`）用一个
反向外边距把它抵掉。

连图之间的白缝则用 `:::overlap{pull="auto"}`：`auto` = 一个块间距（`spacing.block`），
正好抵掉上一块的下外边距。这是「无缝」的显式表达，而不是把默认行为改得含糊。

### 35.7 验证方式

```bash
pnpm --filter @stylewx/components test                 # 28 条原语单测（默认退化 / 参数生效 / 无 position）
STYLEWX_WORKSPACE=B:/stylewx-workspace node apps/mcp-server/scripts/probe-wechat-poster-css.mjs   # 微信实测
STYLEWX_WORKSPACE=B:/stylewx-workspace node assets-src/poster-demo.mjs                             # demo 渲染 + 截图 + 量版面
```

`poster-demo.mjs` 会打印实测版面（不是「看起来对」）：`bleed` 的左右坐标、
`overlap` 与上一块的重叠像素、两屏之间有没有缝、文档 `scrollWidth` 是否超过 390px、
重叠块上沿的命中测试属于谁（层叠顺序）。

### 35.8 还差什么

- **横向画廊**：参考文章用 `overflow-x:auto` + 内层 `width:1000%` + 子项 `width:10%` 做整屏可横滑的图组。
  实测这三条属性都保留（`overflow-x` 在 A 段逐项验过），但读者端能不能滑、滑动手感如何
  只能真机确认 —— 没做，是因为无法用本仓库的链路验证「滑得动」。
- **固定构图**：`screen{min-height}` + `valign` 只做得到「这一屏至少多高、内容居中」；
  真正的「一屏占满整屏高度」需要 `100vh` 一类视口单位，微信正文里不可靠。
- **贴边图注蒙层**：把图注压在图上的做法需要绝对定位或 SVG 叠层，前者被过滤，后者只能在 SVG 里做（已有 `:::cover`）。
- **三栏以上拼贴**：`split` + `col` 天然支持多列，但没做「第 2 列起去除缝」的自动处理，
  多列时需要逐列给 `pull`。
