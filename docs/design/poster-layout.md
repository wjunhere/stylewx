# 版式原语：让 Markdown 排出海报式版面（§35）

上层：[设计说明索引](../DESIGN.md)。组件**语法与清单**见 [`COMPONENTS.md`](../COMPONENTS.md)。

## 35. 版式原语（`:::bleed` / `:::screen` / `:::overlap` / `:::split` + `:::col` / `:::hscroll`）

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
- 一排图能左右滑；而滑不动的场合（只有一张图）不会留下一条空滚动条；
- 以上全部不依赖 `position`，且正文仍是真文本。

### 35.3 原语清单

| 原语 | 作用 | 关键参数 |
|---|---|---|
| `:::bleed` | 全幅块：去掉左右内边距，内部图片 `width:100%` 铺满 | `edge`（贴边 / 出血 px）、`pad`、`gap`、`radius`、`flush` |
| `:::screen` | 全幅色块屏：整屏一色块，上下可出血，内部可嵌套任意组件 | `variant`、`tone`/`bg`/`fg`、`pad`、`min-height`、`valign`、`eyebrow`/`title`/`subtitle` |
| `:::overlap` | 纵向叠压：负 `margin-top` + `z`，把本块压住上一块 | `pull`（`auto` = 一个块间距）、`z`、`bg`、`pad` |
| `:::split` + `:::col` | 左右拼贴：容器排成一行，列用 `span` 定权重、`pull` 允许压过去 | `gap`、`align`、`span`、`pull`、`z`、`bg`/`fg` |
| `:::hscroll` | 横向画廊：一排图可左右滑（纯 CSS），显式 `scroll` 才开启 | `scroll`、`item`、`space`、`hint`、`fade`、`edge` |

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
| `overflow-x:auto` + `overflow-y:hidden` | ✅ 保留 |
| 超宽 track `overflow:hidden` + `width:500%` + **`max-width:500% !important`** | ✅ 保留（`!important` 也在） |
| 子项 `display:inline-block` + `vertical-align:middle` + `width:20%` | ✅ 保留 |
| 项间距用的 `padding-right` | ✅ 保留 |
| `overflow:hidden` / `border-radius` | ✅ 保留（但不能写在滚动容器上，见 §35.6） |
| `transform:scale(0.95)` | ✅ 保留 |
| `box-sizing:border-box` + `padding` | ✅ 保留 |
| `position:relative`（对照组） | ❌ **整条删除**（`top:-10px` 反而留着，但无 `position` 时无效） |

B 段真实产物：`bleed` / `screen` / `overlap` / `split` / `col` / `hscroll` 的**全部行内声明逐条保留**，
取回正文里 `position` 出现 0 次。C 段单独核对横向画廊：滚动容器 `inline-block` / 轨道 `overflow:hidden` + `width` + `max-width !important` /
子项 `inline-block` + 定宽 / 项间距 / 图片 `height:auto` + `box-sizing` 逐条存活，图片 4 张全在，
并且**反面断言**：画廊里没有 `display:flex` / `flex:none` / `flex:1` / `position`（v1 的死因，见 §35.10）。

一条副产品结论（本来没打算测）：`relocate:false` 时**外链 `<img>` 会被微信整条删掉** ——
同一份内容、只把图片换成本地图再上传，读回后 `img` 从 0 张变 4 张。
所以正文图片必须走「上传到素材库 → `mmbiz.qpic.cn`」这条道，这也是 `publish_draft` 默认 relocate 的理由。
探针因此改成用 demo 配图真上传（前置：先跑 `assets-src/poster-demo.mjs`）。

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

### 35.6 横向画廊（`:::hscroll`）

一排图能左右滑。三层结构**逐字对照一篇真机确认可滑的已发布文章**（周末剧场 NO.91），纯 CSS、无 JS。

| 层 | 写法 | 不能改的理由 |
|---|---|---|
| 滚动容器 | `display:inline-block` + `width:100%` + `vertical-align:top` + `overflow-x:auto` + `box-sizing:border-box` | **不加** `border-radius` / `background-clip` / 内边距：会跟着内容被滚动视口裁掉 |
| track | `overflow:hidden` + `width:张数 × item%` + **`max-width:同一个值 !important`** + `box-sizing:border-box` | 读者端给 section 压了 `max-width:100%`，会把 `width:256%` 夹回 100% → 夹了就没东西可滚（v1 真机滑不动的头号嫌疑，§35.10） |
| 子项 | `display:inline-block` + `vertical-align:middle` + `width:100/张数%` + `box-sizing:border-box` | 不用 flex 轨道 / `flex:none` 子项（v1 就没滑）；宽度**向下取整**，保证 N 项加起来 ≤ 100%，否则亚像素舍入会把最后一项挤出轨道被裁掉 |

参数：`scroll`（显式开启横向）、`item`（每项占容器宽度的百分比，默认 78）、
`space`（项间距，用子项右内边距实现，不用 `gap`）、`hint` / `hint-color`（滑动提示文案）、
`edge`（出血，同 `:::bleed`）、`radius`（图片圆角）、`gap`（容器下外边距）。

**退化（三条都退）**：没写 `scroll` / 只有一张图 / 正文里没图片 → 普通纵向图片流，不输出 `overflow-x`。
横向滑动是**显式声明**的，与其它几条原语「不给参数就是普通流式」是同一条规矩。

**图片不变形**：每项 `display:block` + `width:100%` + `height:auto` + `margin:0` + `box-sizing:border-box`。
后两条是必要的：主题 `img{}` 的外边距与描边会被 juice 内联到图上，不写就会在项里多出 40px / 宽出 6px。

**真机未验（硬边界）**：本仓库验不了读者端手感。本地 Chromium 只证明「能滚、不挤成两行、不变形」，
草稿 API 只证明「属性存活」—— 而 v1 恰好两项全绿、**真机就是不滑**（§35.10）。
所以现在的立论只是「与一篇真机可滑的文章同构」，不是「已验证」；发布后必须由人拿手机预览确认。

### 35.7 与既有排版的关系（margin 折叠）

`bleed` 默认 `padding:0`、没有边框，因此子块的下外边距会**穿过容器**与下方折叠 ——
这一条让「容器 margin + 子块 margin」不会叠成双倍缝。但一旦设了 `radius` / `frame`
（形成 BFC，裁切或描边），折叠就停了，于是会多出一段；`trim`（默认跟 `clip`）用一个
反向外边距把它抵掉。

连图之间的白缝则用 `:::overlap{pull="auto"}`：`auto` = 一个块间距（`spacing.block`），
正好抵掉上一块的下外边距。这是「无缝」的显式表达，而不是把默认行为改得含糊。

### 35.8 验证方式

```bash
pnpm --filter @stylewx/components test                 # 42 条原语单测（默认退化 / 参数生效 / 无 flex 轨道 / 有 max-width 覆盖 / 无 position）
STYLEWX_WORKSPACE=B:/stylewx-workspace node assets-src/poster-demo.mjs   # 先跑：生成 demo 配图 + 渲染 + 截图
STYLEWX_WORKSPACE=B:/stylewx-workspace node apps/mcp-server/scripts/probe-wechat-poster-css.mjs   # 微信实测（写草稿）
```

`poster-demo.mjs` 会打印实测版面（不是「看起来对」）：`bleed` 的左右坐标、
`overlap` 与上一块的重叠像素、两屏之间有没有缝、文档 `scrollWidth` 是否超过视口宽（375px）、
重叠块上沿的命中测试属于谁（层叠顺序）；横向画廊则打印
**可视宽 / 可滚宽 / 最大滑动量 / 子项占几行 / 图片宽高比偏差**，并把 `scrollLeft` 设到最大后再截一张
（`hscroll-scrolled.png`）—— 这张图是「它真的会滚」的唯一本地证据。

> 真机（微信读者端）的手感不在这条验证链路里。**本地能滚 ≠ 真机能滑**，见 §35.10。

### 35.9 还差什么

- **横向画廊的真机手感**：结构已按真机可滑的文章同构重写（§35.10），但「这一次到底滑不滑」只能由人拿手机预览确认——仓库里没有能替代它的手段。
- **首尾吸附**：`scroll-snap` 在 BANNED 里（实测不可靠），所以滑到哪算哪，没有「一张一张对齐」。
- **多行折行**：`hscroll` 永远一行；想折成两层就写两个 `:::hscroll`（或直接用 `:::gallery`）。
- **固定构图**：`screen{min-height}` + `valign` 只做得到「这一屏至少多高、内容居中」；
  真正的「一屏占满整屏高度」需要 `100vh` 一类视口单位，微信正文里不可靠。
- **贴边图注蒙层**：把图注压在图上的做法需要绝对定位或 SVG 叠层，前者被过滤，后者只能在 SVG 里做（已有 `:::cover`）。
- **三栏以上拼贴**：`split` + `col` 天然支持多列，但没做「第 2 列起去除缝」的自动处理，
  多列时需要逐列给 `pull`。

### 35.10 真机实测记录：v1 滑不动 → v2 同构重写

这一节记的是一次**真实的判断失误**，因为它的教训比结论值钱。

**v1（已废弃）**：`hscroll` 输出的是 `flex:1` 的滚动容器 + `display:flex` 的轨道 + `flex:none` 的子项，
轨道只有 `width:N%`。当时的验收是：草稿 API 回读属性全在、本地 Chromium 375px 实测可滚 585px。
**两项都绿**。但主人拿手机打开草稿时，最后四张图**滑不动**。

**对照证据**（重抓了一篇真机确认可滑的已发布文章，周末剧场 NO.91 的横滑段落）：

| | 那篇文章（可滑） | 我们的 v1（滑不动） |
|---|---|---|
| 滚动容器 | `display:inline-block` + `width:100%` + `vertical-align:top` | `flex:1` + `min-width:0`（flex 子项） |
| 轨道 | `overflow:hidden` + `width:1000%` + **`max-width:1000% !important`** | `display:flex` + `width:256%`，**没有 max-width** |
| 子项 | `display:inline-block` + `vertical-align:middle` + `width:10%` | `flex:none` + `width:25%` |

两个候选死因，都无法在仓库里定罪：

1. **读者端给 section 压了 `max-width:100%`**，把 `width:256%` 夹回 100% → 内容不溢出 → 没有可滚的余地。
   那篇文章偏偏写了 `max-width:1000% !important`，这不是随手写的（现在我们也照写）。
2. **flex 轨道 + `flex:none` 子项**在微信内核（尤其 Android X5）里不产生溢出宽度。

所以 v2 的做法不是「再改一版试试」，而是**两个都改**：结构逐字对照那篇可滑的文章（inline-block 三层 + `max-width` 覆盖），
并把右侧遮挡渐变（它需要 flex 行 + 负 margin）**整个拿掉** —— 在求证阶段，任何「只有我们能解释的写法」都是负债。

**顺带修的漄**：`!important` 原本会被内联阶段**无声抹掉**（core 的 juice 选项 `preserveImportant: false`），
于是就算写了 `max-width:N% !important` 也白写。已改为保留（现有 36 套主题与其它组件都不写 `!important`，对旧产物零影响），
并加了一条单测守住「画廊轨道必须有 max-width 覆盖」。

**同源的防御**：出血块（`bleed` / `screen` / `split` / `hscroll{edge}`）的宽度是「容器宽 + 两侧出血」，
同样会被 `max-width:100%` 夹 → 夹了就会整体左移、右侧留白。现在只要 `edge` 生效就补一条
`max-width:200%`（不加 `!important`：非 `!important` 时行内本来就赢；是 `!important` 时这一条也顶不住，
得像轨道那样硬顶，但那需要真机证据才值得）。

**明文结论：本地能滚不等于真机能滑。** 草稿 API 只能证明属性存活，Chromium 只能证明布局对；
读者端是第三个环境，我们没有任何手段在仓库里跑它。所以 `hscroll` 的验收标准只能是：
结构与该篇可滑文章同构 + 真人拿手机预览确认。在有人确认之前，它就是「**待复验**」。

**哪条草稿对应哪个实现**（草稿箱里按标题分辨）：

| 标题 | 对应 |
|---|---|
| `[probe] 版式原语 CSS 存活实测 …` | v1：flex 轨道、无 max-width（**真机不滑**，已废弃） |
| `[probe] 版式原语 v2（inline-block 画廊）…` | v2：当前实现，稿内首行有红框恒幅说明 |

最新 v2 草稿的 media_id 在交付报告里；`probe-wechat-poster-css.mjs` 每次运行都会写一条新的 v2 稿。

**退路（如果 v2 也滑不动）**：不动产权，降到不承诺滑动的版式 ——（a）一行展示 2 张、其余用 `:::gallery` 折行；
（b）用 `:::bleed` 一张一张竖排（信息不少，只是要滚页面）；（c）保留 `:::hscroll` 但文档里标「待真机」。
宁可少一个功能，不留下一个假的功能。
