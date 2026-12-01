# 版式原语：让 Markdown 排出海报式版面（§35）

上层：[设计说明索引](../DESIGN.md)。组件**语法与清单**见 [`COMPONENTS.md`](../COMPONENTS.md)。

## 35. 版式原语（`:::bleed` / `:::screen` / `:::overlap` / `:::split` + `:::col` / `:::hscroll` / `:::vtext` / `:::fold` / `:::hero`）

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
- 长名单能被**折叠**在一段固定高度里上滑阅览，底边渐隐提示还有内容；
- 图片能按给定**比例**出现（9:16 / 4:3 / 21:9），裁切而不压扁；
- 文字能压在图片上，仍然可搜、可选中、可改；
- 以上全部不依赖 `position`，且正文仍是真文本。

### 35.3 原语清单

| 原语 | 作用 | 关键参数 |
|---|---|---|
| `:::bleed` | 全幅块：去掉左右内边距，内部图片 `width:100%` 铺满 | `edge`（`true` 贴正文内框 / `screen` 贴屏幕边 / 像素）、`fill`、`pad`、`gap`、`radius`、`flush` |
| `:::screen` | 全幅色块屏：整屏一色块，上下可出血，内部可嵌套任意组件 | `variant`、`tone`/`bg`/`fg`、`pad`（容器内边距）、**`text-pad`**（内容内边距）、`fill`/`min-height`/`aspect`、`skew`/`rotate`、`valign`、`eyebrow`/`title`/`subtitle` |
| `:::overlap` | 纵向叠压：负 `margin-top`，把本块压住上一块 | `pull`（`auto` = 一个块间距）、**`edge`**、`z`、`bg`、`pad` |
| `:::split` + `:::col` | 左右拼贴：容器排成一行，列用 `span` 定权重、`pull` 允许压过去 | `gap`、`align`、`span`、`pull`、`z`、`bg`/`fg` |
| `:::hscroll` | 横向画廊：一排图可左右滑（纯 CSS），显式 `scroll` 才开启 | `scroll`、`item`、`space`、**`aspect`**、`hint`/`hint-color`、`edge` |
| `:::vtext` | 竖排文字：字从上往下、行从右往左（`writing-mode`） | `size`、`height`、`weight`、`tracking`、`tone`/`fg`、`align` |
| `:::fold` | 竖向折叠：固定高度 + 框内上滑 + 底边渐隐 | `height`、`fade`、`fade-color`、`hint`/`hint-color`、`bg`、`gap` |
| `:::hero` | 图上叠字：背景图做底，文字按正常流排在上面 | `image`、`height`/`aspect`、`align`、`scrim`、**`board`/`board-bg`/`board-fg`/`board-pad`**、**`bg-position`**、`fg`、`pad`、`radius`、`edge` |

图片比例不是新原语，是 `:::image` 的参数（`aspect` / `fit` / **`gap`**），理由见 §35.16 ②。
粗体的五个参数是 **v6 新增**（真文章实测补的缺口，见 §35.19）。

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

**③ `z-index` 对普通块无效，但图片会盖住后一块的背景。** 两件事、两个解法，别搞混（详见 §35.13）：
- `z-index` 只对定位元素与 flex/grid 子项生效。`col` 是 flex 子项 → 生效；`overlap` 是普通块 → **不生效**
  （本地实测：A 带 `z-index:3` 且 DOM 在前，仍被 `z-index:1`、DOM 在后的 B 盖住）。
- 但 `overlap` 必须能压住上一屏的**图片**：图片是替换元素，即使 `display:block`，
  它的绘制阶段也晚于后面那个块的**背景**。解法是给 `overlap` 一条 `transform: translateZ(0)`，
  把它提升为层叠上下文（绘制阶段跳到所有流内内容之后）。
代价：多一个层叠上下文（GRAY 档、实测保留）；`pull=0` 且不给 `z` 时完全不输出，默认输出与普通流式一致。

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

**真机结论：Android 已验 / iOS 未验**（小米 HyperOS / 微信 Android 客户端，**单机单次**，§35.14）。
本仓库仍然验不了读者端手感 —— 本地 Chromium 只证明「能滚、不挤成两行、不变形」，
草稿 API 只证明「属性存活」—— 而 v1 恰好两项全绿、**真机就是不滑**（§35.10）。
所以这条能力的立论是「与一篇真机可滑的文章同构 + 一次真机确认」，不是跨机型常量：
换机型 / 换微信版本要重新确认，iOS 差异未知。

### 35.7 与既有排版的关系（margin 折叠）

`bleed` 默认 `padding:0`、没有边框，因此子块的下外边距会**穿过容器**与下方折叠 ——
这一条让「容器 margin + 子块 margin」不会叠成双倍缝。但一旦设了 `radius` / `frame`
（形成 BFC，裁切或描边），折叠就停了，于是会多出一段；`trim`（默认跟 `clip`）用一个
反向外边距把它抵掉。

连图之间的白缝则用 `:::overlap{pull="auto"}`：`auto` = 一个块间距（`spacing.block`），
正好抵掉上一块的下外边距。这是「无缝」的显式表达，而不是把默认行为改得含糊。

### 35.8 验证方式

```bash
pnpm --filter @stylewx/components test                 # 161 条组件单测（默认退化 / 参数生效 / 无 position）
STYLEWX_WORKSPACE=B:/stylewx-workspace node assets-src/poster-demo.mjs   # 先跑：生成 demo 配图 + 渲染 + 截图 + 量版面
STYLEWX_WORKSPACE=B:/stylewx-workspace node apps/mcp-server/scripts/probe-wechat-poster-css.mjs   # 微信实测（写草稿）
```

`poster-demo.mjs` 会打印实测版面（不是「看起来对」）：`bleed` 的左右坐标、
`overlap` 与上一块的重叠像素、两屏之间有没有缝、文档 `scrollWidth` 是否超过视口宽（375px）、
重叠块上沿的命中测试属于谁（层叠顺序）；横向画廊则打印
**可视宽 / 可滚宽 / 最大滑动量 / 子项占几行 / 图片宽高比偏差**，并把 `scrollLeft` 设到最大后再截一张
（`hscroll-scrolled.png`）—— 这张图是「它真的会滚」的唯一本地证据。

v5 起再加三件：`fold` 打印**容器高 / 内容高 / 可滚量 / 渐隐层覆盖区间 / 底边到下一块的距离**，
并做两件事——把元素滚进视口后做一次**命中测试**（渐隐层中心点必须命中滚动内容，证明 `pointer-events:none` 生效），
以及**藏掉渐隐层再截一张图比字节**（`fold-with-fade.png` / `fold-without-fade.png`：两张一样 = 渐变被文字盖住，
等于没做）；`image` 打印**盒子比例 vs 声明比例 vs 原图比例**（偏差应为 0.00x，且原图比例不同 = 真的裁切了）；
`hero` 打印**背景层顺序 / background-size / justify-content / 文字块中心在盒子里的相对位置**。

> 真机（微信读者端）的手感不在这条验证链路里。**本地能滚 ≠ 真机能滑**（hscroll v2 已由真机确认，
> Android 单机单次；iOS 未验），见 §35.10。

### 35.9 还差什么

- **横向画廊的其余平台**：v2 已在 Android 真机确认能滑（§35.14，单机单次）；**iOS 未验**，
  换机型 / 换微信版本也要重新确认 —— 仓库里没有能代替真机的手段。
- **首尾吸附**：`scroll-snap` 在 BANNED 里（实测不可靠），所以滑到哪算哪，没有「一张一张对齐」。
- **多行折行**：`hscroll` 永远一行；想折成两层就写两个 `:::hscroll`（或直接用 `:::gallery`）。
- **固定构图**：`screen{min-height}` + `valign` 只做得到「这一屏至少多高、内容居中」；
  真正的「一屏占满整屏高度」需要 `100vh` 一类视口单位，微信正文里不可靠。
- **折叠块的嵌套滚动**：`:::fold` 里放 `:::hscroll` **结构允许**（两层轴不同：fold 纵向 / 画廊横向，
  本地几何互不干扰，§35.17），但手指落点之争只能真机看，**未验**；`hscroll{edge}` 放进 fold 会被
  fold 的 `overflow-x:hidden` 裁掉，别这么用。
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

**同源的防御**：出血块（`bleed` / `screen` / `split` / `hscroll{edge}` / `hero`）的宽度是「容器宽 + 两侧出血」，
同样会被 `max-width:100%` 夹 —— 这一条**已经在真机上翻车过**：症状不是「整体左移」而是
**左边贴死、右边一条白边**（整篇都有，不是某一屏）。现在只要 `edge` 生效就补一条
`max-width:200% !important`。

> **早先的判断是错的（留在这里当教训）**：原话是「不用 `!important`：非 `!important` 时行内声明本来就赢」——
> 只对了半句。行内声明赢的只是**同一重要级别**下的特异性；读者端那条带 `!important`，行内非 important 必输。
> **同稿 A/B 就在手边**：hscroll 轨道写的是 `max-width:N% !important`（真机滑得动），
> 出血块写的是 `max-width:200%`（真机漏白）—— 一份产物两种写法两种结果，当时没看出来。
> 实测记录与单边成因见 **§35.18**。

**明文结论：本地能滚不等于真机能滑。** 草稿 API 只能证明属性存活，Chromium 只能证明布局对；
读者端是第三个环境，我们没有任何手段在仓库里跑它。所以 `hscroll` 的验收标准是：
结构与该篇可滑文章同构 + 真人拿手机预览确认 —— **v2 已过这一关**（Android / 小米 HyperOS /
微信 Android 客户端，**单机单次**，§35.14）。它不是跨机型常量：换机型 / 换微信版本要重新确认，
**iOS 未验**。

**哪条草稿对应哪个实现**（草稿箱里按标题分辨）：

| 标题 | 对应 |
|---|---|
| `[probe] 版式原语 CSS 存活实测 …` | v1：flex 轨道、无 max-width（**真机不滑**，已废弃） |
| `[probe] 版式原语 v2（inline-block 画廊）…` | v2：当前实现，稿内首行有红框恒幅说明 |

最新 v2 草稿的 media_id 在交付报告里；`probe-wechat-poster-css.mjs` 每次运行都会写一条新的 v2 稿。

**退路（v2 已验，当前用不到；将来某个平台上滑不动时）**：不动产权，降到不承诺滑动的版式 ——
（a）一行展示 2 张、其余用 `:::gallery` 折行；（b）用 `:::bleed` 一张一张竖排（信息不少，只是要滚页面）；
（c）保留 `:::hscroll` 但把该平台标成「未验」。宁可少一个功能，不留下一个假的功能。

### 35.11 一屏高度（`fill` / `aspect`）：保留 ≠ 正确

问题：让 `:::screen`（或 `:::bleed`）撑出「手机一屏」。

`fill` 输出 `min-height:100vh` + `min-height:100dvh`（先 vh 后 dvh：不支持 dvh 的 WebView
会丢掉后一条非法声明、回落 vh，不用写两套模板）；`fill="svh"` 输出 `100svh`。
`aspect="9/16"` 输出 `aspect-ratio`，用宽度反推高度。

**草稿 API 实测（v3 稿）**：`height:100vh` / `100dvh` / `100svh` / `min-height:100vh` / `min-height:100dvh` /
`aspect-ratio:9/16` / `height:100%` —— **七条全部原样保留**。保留只说明「没被删」，不等于「量对了」。

**Android 真机结论（小米 HyperOS / XWeb，v3 稿）**：`fill`（`100vh`）≈ 手机屏幕高度的 **80%**，
也就是**阅读区**（屏幕扣掉状态栏与微信导航栏的那一块）。这是**对的结果**：`vh` 指的是读者的
**布局视口**，本来就等于阅读区，不等于物理屏幕。

> 修正一条早先的错误预测：曾经写「`100vh` ≥ 可见区、可能多出 60–100px」。方向反了 ——
> 它**基本等于阅读区**，不需要额外扣减。→ `fill` 判为 **Android 可用**，误差可接受；
> 代价只是「一屏」小于物理屏幕（底部还留着微信自己的栏），内容照常居中留余量即可。

本地 Chromium（375×812）量到的语义（只能说明浏览器把声明解释成什么）：

| 声明 | 本地结果 | 说明 |
|---|---|---|
| `100vh` / `100dvh` / `100svh` | 都是 **812px**（= `window.innerHeight`） | Chromium 里三者同值（无浏览器 chrome 遮挡） |
| `aspect-ratio:9/16`（宽 343） | 高 **610px**（= 343 ÷ 9 × 16） | 比例可以代替固定高度，且跟着宽度自适应 |
| `height:100%`（父级 `height:auto`） | 高 **50px**（内容高度） | 链条中间断了就退化成内容高度 —— 不是 0，也不是一屏 |

`aspect-ratio` 在 **Android 已验**能生效，可以代替固定高度。
**iOS 未验，与 Android 的差异未知**（不要按「一般是 WebKit」去推测）。

关于 `vh` / `dvh` / `svh` 是否同值：草稿 API 三者都保留，本地 Chromium 三者同值，Android v3 稿
**没有细看**。实现上不需要区分 —— 只输出 `vh` + `dvh` 回落（前者配老内核、后者配带动态工具栏的内核），
v4 probe 的 D 段把三块**并排**摆（差 1px 也会让底边不齐），一眼就能确认，不需要人去逐项比对。

固定 `min-height` 对应屏幕多少（**算术推算，不是实测**）：按各机型 CSS 视口高度折算占比。

| `min-height` | 667（4.7 寸） | 800（常见 Android） | 844（6.1 寸） | 915（Pixel 7） | 932（6.7 寸） |
|---|---|---|---|---|---|
| 520px | 78% | 65% | 62% | 57% | 56% |
| 560px | 84% | 70% | 66% | 61% | 60% |
| 640px | 96% | 80% | 76% | 70% | 69% |

结论（按平台分开）：

- **Android 已验**：要「整屏」→ 用 `fill`（`100vh` ≈ 阅读区）；要「跨机型稳定不抖」→
  用 `min-height:560px`–`640px`。
- **iOS 未验**，差异未知：同一套属性在 WKWebView 里是否同样按阅读区解释，尚无数据。
- 不要用 `height:100%`：父级高度是 auto，它只会退化成内容高度（Android 与本地一致）。

### 35.12 出血边界：贴边标定值 44、阀 56，两个数别混

`edge` 的负外边距只能贴到**我们自己容器**的边。这里有两个不同的上限，混起来就会得出错误结论：

| | 数值 | 能不能验 |
|---|---|---|
| **本地上限** = 容器左右内边距 | 等于主题 `pagePadding` 的水平值：只有 `20 / 22 / 24 / 28px` 四档（**最大 28**） | 能：本地 Chromium 一量就是 |
| **读者端容忍度** = 外壳 chrome | 微信阅读页在正文两侧另占的宽度：**22px**（Android 标定，§35.15） | 能，但只能真机看阶梯条 |

本地实测（probe 的 E 段阶梯，容器内边距 22px）：

```
-8px  left= 14 right=361     -24px  left= -2 right=377  ← 开始溢出本页
-12px left= 10 right=365     -28px  left= -6 right=381  ← 溢出
-16px left=  6 right=369     -32px  left=-10 right=385  ← 溢出
-20px left=  2 right=373
```

→ 本地上限正好落在「23px 起溢出」，与容器内边距 22px 吻合。这条只说明**本地几何**。

两段加起来才是「贴到屏幕边」需要的量：`pagePadding + chrome = 22 + 22 = 44px`（这是阶梯容器的口径）。

**Android 真机实测的演进**：v3 稿里 `-32px` **仍没贴到屏幕边**；v4 把阶梯下探到 `-56px` 后，
**`-44px` 那一档刚好贴边**（§35.15）。旧稿按「参照条离屏幕左边约 39pt」估的那个 ~39px
偏小了 5px —— 目测读数不如阶梯读数，后者才是可用的那个。

常量现状（都在 `components/src/components/poster.ts`，对外可读）：

| 常量 | 值 | 语义 |
|---|---|---|
| `READER_CHROME_PX` | `22` | 读者端两侧 chrome 的**标定值**（Android / 小米 HyperOS / 微信 Android 客户端，**单机单次**，§35.15） |
| `MAX_SAFE_BLEED` | `56` | **只是防误写的阀**，不是实测上限：「贴边」的标定值是 44 |
| `edge="screen"` | `pagePadding + READER_CHROME_PX` | 目标屏幕边：22px 页边距 → 44，24px → 46 |

**46 与 44 差的那 2px 不是 bug**：44 是阶梯量出来的（阶梯容器内边距 **22** + chrome 22），
46 是「主题 pagePadding **24** + chrome 22」。chrome 是同一个 22，差的只是容器内边距。
核对某个主题的 `edge="screen"` 会不会贴边时，要代**该主题自己的 pagePadding** 再算，
不要直接拿 44 去比表格里的 46；反过来，看到 46 也不要以为组件多出血了 2px。

超过 `MAX_SAFE_BLEED` 一律 **clamp 并报诊断**（"出血量 Npx 超过当前安全阀 56px，已收敛"），
不留「能写坏页面却没提示」的参数。

还有一条**跟数值无关**的硬要求：出血块的 `max-width` 兜底值必须带 `!important`
（`200% !important`），否则读者端那条 `max-width:100%!important` 会把它夹回去，
右边让出一条 `chrome + edge` 宽的白边 —— 真机已翻车一次，记录与成因见 **§35.18**。

告诉人看的**失败信号只有三个**（其余都不算失败）：

1. 页面能**左右晃**（出现横向滚动）；
2. **右侧被裁**（内容/文字超出屏幕、看不全）；
3. **只有一侧漏白、另一侧贴死**。贴边差 2px 不算（那是 chrome 标定的误差），
   但「左 0 / 右边一条白带」是宽度被读者端 `max-width` 夹住的铁证 —— 别当成「出血量没调够」
   去加 `edge`，那只会把右边继续留在原地、把左边裁掉更多（成因见 §35.18）。

真机标定记录（怎么读阶梯条、哪档贴边、为什么 46 与 44 差 2px）见 §35.15。

### 35.13 叠压层级 / 斜切 / 竖排：Android 已验的结论

**叠压（谁压谁）** —— Android 真机复现了本地结论，现已不是推测：

1. `z-index` **只对定位元素与 flex/grid 子项生效**。普通块流里它完全不顶用：
   A（`z-index:3`，DOM 在前）依然被 B（`z-index:1`，DOM 在后）盖住 —— **真机看到的就是蓝（B）在上**。
   → 所以 `:::col`（flex 子项）的 `z` 是真的；普通块的叠压**只能靠 DOM 顺序**（后写的在上面），
   `z` 只在该块恰好是 flex 子项时才有意义。
2. **图片会盖住后一块的背景**。图片是替换元素，即使 `display:block`，它的绘制阶段也晚于后面那个块的背景。
   → 想让「后一块（白底卡片）压住前一屏的图」，唯一可用的手段是给后一块 `transform: translateZ(0)`
   把它提升为层叠上下文。这是 `overlap{pull}` 里那条 transform 的**真正理由**
   （早期误写成「让 z-index 生效」，那个说法是错的，已改）。
   本地守护：`assets-src/poster-demo.mjs` 打印「层叠顺序」命中测试，这条一坏就红。

**斜切 / 旋转（`screen{skew,rotate}`）** —— **Android 已验**：`skewX` 与 `rotate` 都生效、且没被裁。
iOS 未验，差异未知。代价：变换后的四角会溢出原盒，**不要用在贴边/出血块上**（否则可能让页面能左右晃）。

**竖排文字（`:::vtext`）** —— **Android 已验可用**：`writing-mode: vertical-rl` 真的把字竖着排了（从右往左）。
iOS 未验，两端差异未知。实现只靠这一条属性：中文在 `vertical-rl` 下默认直立，不需要 `text-orientation`
（该属性不在微信白名单里，能不写就不写）；英文/数字会被旋转 90°，写竖排标题请用中文。

### 35.14 真机验证记录（v4，已回）

v4 一条草稿覆盖全部（标题 `[probe] 版式原语 v4（出血阶梯 -32…-56 + edge="screen"）…`，
稿内首行有红框横幅）。两个问题都回了：

| # | 位置 | 看什么 | 结果 |
|---|---|---|---|
| 1 | E 段（灰参照条 + 七条横条 `-32…-56px`） | 哪一档**刚好贴到屏幕左右两边**；再往下一档是否开始能左右晃/被裁 | **`-44px` 刚好贴边**；`-56px` 档也没出异常 → chrome 回填 **22**（§35.15） |
| 2 | 任意位置 | 整页能不能左右晃；右侧文字有没有被裁掉 | **不能晃、没被裁** → 合规 |

**已验完、不用再试的**（Android，小米 HyperOS / XWeb）：hscroll v2 横滑（§35.10）、
`fill` ≈ 阅读区高度（§35.11）、`aspect-ratio` 生效（§35.11）、`z-index` 对普通块无效（§35.13）、
`skew/rotate` 生效不裁（§35.13）、`writing-mode` 竖排可用（§35.13）、出血贴边 44（§35.15）、
v5 的折叠 / 图片比例 / 图上叠字（§35.17）。

**下一轮才需要（不急；缺数据就写「未验」，不要推测）**：

- **iOS（WKWebView）全部未验** —— 不要按「都是 WebKit」推。
- **真上限未知**：`-56px` 档都没出问题，所以「从多少 px 开始晃 / 被裁」还没有数据；
  `MAX_SAFE_BLEED = 56` 因此只是阀，不是上限。要拿到真值得再开一轮 `-60…-96` 的阶梯。
- **24px 页边距主题的 46px 没上过真机**：44（阶梯 22 + chrome 22）已验，46（= 24 + 22）是同一算式推的，未验。

> v5 的三个新能力（折叠 / 图片比例 / 图上叠字）**已回**（2026-11-30，Android 三项全过）→ §35.17。

### 35.15 真机标定记录（一条一行，**单机单次**）

下面每个数字都来自**一个人、一台机、一次观察**，不是跨机型常量。换机型 / 换微信版本 / 换系统字号，
都可能偏。要改 `READER_CHROME_PX` 或断言「贴边」，先重跑阶梯
（`apps/mcp-server/scripts/probe-wechat-poster-css.mjs`）—— 不要凭印象改常量，也别按「都是 WebView」推测。

| 日期 | 平台 | 观测 | 结论 |
|---|---|---|---|
| 2026-11-30 | Android · 小米 HyperOS · 微信 Android 客户端 | v4 出血阶梯（阶梯容器左右内边距 22px，七档 `-32…-56`）里 **`-44px`** 那一档刚好让色条贴到屏幕左右两边 | 读者端 chrome = 44 − 22 = **22px** → `READER_CHROME_PX` 17 → 22 |
| 2026-11-30 | 同上 | `-56px` 一档也没有出现异常 | `MAX_SAFE_BLEED` 保持 56（阀）；但它不是「会晃」的阈值 |
| 2026-11-30 | 同上 | 整页**不能左右晃**，右侧**未被裁** | 出血没有触发横向滚动 = 通过；这两个才是失败信号（白边不算） |
| 2026-11-30 | 同上 | v5 稿 F 段（`:::fold{height="200px"}`，14 行主创名单）：手指在**框内**上滑能读到末尾「特别鸣谢」 | 框内滚动成立、渐隐层没拦住触摸 → `:::fold` **Android 已验**（iOS 未验） |
| 2026-11-30 | 同上 | v5 稿 G 段（`:::image{aspect="9/16"}`，原图 900×1100）：显示成 9:16，内容是**裁**、不是压扁 | `aspect-ratio` + `object-fit` 在读者端生效 → 图片比例 **Android 已验**（iOS 未验） |
| 2026-11-30 | 同上 | v5 稿 H 段（`:::hero`，白字压在图上）：字看得清、压暗层正常显示 | 多层背景层序与压暗生效 → 图上叠字 **Android 已验**（iOS 未验） |

口径提醒：**44 是阶梯容器（内边距 22）的口径**，`edge="screen"` 算的是 **该主题 pagePadding + 22**，
所以 24px 页边距的主题会输出 46。差的那 2px 是容器内边距不同，不是 bug（§35.12）。

### 35.16 折叠 / 比例 / 叠字（v5）

三条能力，共同前提：**只用实测保留的声明**，且都不碰 `position`。

**真机结论（2026-11-30）：三项全部通过 —— Android 已验 / iOS 未验。**
`:::fold` 框内手指能上滑 ✅ / `:::image{aspect="9/16"}` 原图 900×1100 **被裁成 9:16、不是压扁** ✅ /
`:::hero` 白字看得清、压暗层正常显示 ✅。口径同 §35.15：**一个人、一台机、一次观察**
（小米 HyperOS / 微信 Android 客户端），不是跨机型常量；**iOS 与「从多少 px 开始晃/被裁」仍然没有数据**。
逐项观测见 §35.17。

#### ① `:::fold` 竖向折叠（固定高度 + `overflow-y:auto` + 底边渐隐）

为什么不是 `<details>`：它被剥到只剩 `<summary>`（`COMPONENTS.md` §2），点击展开在正文里根本不通。
真实做法是**给它一个高度，超出的部分让它自己滚**，底边渐隐告诉读者「还能上滑」（参考文章里一篇用了 6 次）。

结构三层，**逐字照抄 hscroll v2 的成功经验**（§35.10）：

| 层 | 写法 | 不能改的理由 |
|---|---|---|
| 滚动容器 | `display:inline-block` + `width:100%` + `vertical-align:top` + `height` + `overflow-y:auto` + `overflow-x:hidden` + `box-sizing:border-box` | **不加** `border-radius`（会把内容按圆角裁掉）；`overflow` **成对给**（只给 `-y` 会被补出一条横向滚动条） |
| 渐隐层 | 兄弟层：`height:H` + `margin-top:-H` + `background-image:linear-gradient(透明→底色)` + `transform:translateZ(0)` + `pointer-events:none` | 不用 `position`；`transform` 才让它画在**文字之上**（§35.13 同一条绘制阶段规则）；`pointer-events:none` 让底部那条照样能被手指拖 |
| 提示 | 普通块 `text-align:center` | 只是文案，不需要手感 |

两个数必须相等：`height` 与 `margin-top` 都是渐隐高度 —— 这样它只盖住最后 H px，
并且**下一块仍从滚动容器底边开始**（负外边距把整块抬上去，盒底正好落在容器底边）。

参数：`height`（折叠高度）、`fade`（默认 56）、`fade-color`（默认跟 `bg`，再默认白色）、
`hint` / `hint-color`、`bg`、`gap`。

退化：不给 `height` → 正常流式展开，**一条 `overflow` 都不输出**；`height` 写歪 → 报诊断 + 退化成流式
（不静默截成 0 高）。

代价 / 逃生口：滚动容器上**没有** `pad` 与 `radius`。要圆角就套一层 `:::bleed{radius}`，把圆角写在**不滚的外层**。

**草稿 API 回读（v5 稿 A 段 `fold-scroll` / `fade-layer`，B 段 `fold`）**：`display:inline-block`、
`vertical-align:top`、`height:120px`、`overflow-y:auto`、`overflow-x:hidden`、`margin-top:-56px`、
`transform:translateZ(0)`、**`pointer-events:none`**、渐变 —— 逐条保留。

**本地 375px 几何**：容器高 240 / 内容高 473 → 框内可滚 **233px**；渐隐层占 `184…240`（正好最后 56px）；
底边到下一块 67px（= 提示行 + 块间距，没被压住）；**命中测试**：渐隐层中心点命中 `<li>`
（证明 `pointer-events:none` 生效）；**A/B 像素**：藏掉渐隐层后同一块元素截图字节不同
（`fold-with-fade.png` / `fold-without-fade.png`）—— 这是「渐变真的画在文字上面」的唯一本地证据。

**Android 真机已验（单机单次，2026-11-30）**：`height="200px"` 的框里，手指在**框内**上滑能读到末尾
（「特别鸣谢」），底边那条渐隐层没拦住触摸 —— 即 `overflow-y:auto` 与 `pointer-events:none`
在微信 Android 客户端里都按预期工作。**iOS 未验**（§35.17）。

#### ② 图片比例：`:::image{aspect}`，选的是**路线 A**

海报的节奏由图片比例决定，而 `aspect` 原本只在 `:::screen` 上。两条路线都在同一条 v5 稿里实测过：

| | A：`<img>` + `aspect-ratio` + `object-fit` | B：`background-image` + `background-size:cover` 的 section |
|---|---|---|
| 草稿 API 回读 | ✅ `aspect-ratio:9/16` / `object-fit:cover` / `height:auto` 全保留 | ✅ `background-size` / `-position` / `-repeat` 全保留，但**有硬前提**（见 ④） |
| 保留 `alt` | ✅ | ❌ |
| 微信「点击看大图」 | ✅ 只有 `<img>` 有 | ❌ |
| 图搬迁 | 已在管线里（`<img src>`） | 必须扩展 relocate（本轮已做） |
| 失败长什么样 | `object-fit` 丢了 → **图被拉变形**（人变胖/变瘦） | URL 没搬 / 带引号 → **整条 style 被清空**（白板一块） |

→ **选 A**：它多两个真功能（`alt`、点击预览），而它的代价（可能变形）**看得见**；
B 的代价（整块不显示）看不见 —— 本地预览一切正常，读者端一片白。

代价说清：A 依赖 `object-fit`（GRAY 档，v5 稿实测保留；**Android 真机已验（单机单次，2026-11-30）**：
原图 900×1100 在 `9/16` 下**被裁**、不是压扁；**iOS 未验**，§35.17）。
退一步说：若只丢了 `aspect-ratio` 而 `object-fit` 还在，图会按原图显示（不是变形，只是没裁）。

参数：`aspect`（`9/16` / `16:9` / `1` / `0.75`，`:` 与 `/` 都收，**不写死任何比例常量**）、
`fit`（`cover` / `contain`）。

退化：不给 `aspect` → **一条比例声明都不输出**，行为与加参数之前完全一致
（`object-fit` 照旧输出，它对没有高度约束的图无影响）。

本地：9:16 → 盒子 331×588（声明比例偏差 **0.000**，原图 0.818 → 真的裁了，不是压扁）；
21:9 → 331×142（偏差 0.001）。

#### ③ `:::hero` 图上叠字（背景图 + 正常流文字）

`position` 被草稿 API 整条过滤，所以「字压图上」不是定位，而是**一块背景图容器 + 文字作为普通子节点**，
用 `padding` 与 `flex` 对齐。文字仍可搜、可选中、可改。

可读性层 = 多层背景的**第一层**：`background-image: linear-gradient(压暗), url(图)`。
**层序不是自由的**：CSS 里第一层画在最上面，把 `url()` 写在前面等于把压暗层藏到图后面
（图不透明时完全看不见，除非图本身有透明区）。v5 稿的 H1 / H2 就是这个对照。

`align` 一次决定两件事：文字块的垂直位置（`justify-content: flex-start / center / flex-end`）
**和压暗层的方向**（文字坐在哪一端，哪一端就更暗）。

参数：`image`、`height`（输出 **`min-height`** —— 文字多了宁可整块变高，也不裁字）、`aspect`、`align`、
`scrim`（0~1，`0` 就不输出压暗层）、`fg`、`tone` / `bg`、`pad`、`radius`、`edge`、`recolor`、`flush`、`gap`。

退化：没有 `image` → **纯色块屏**（`background-color` 取 tone / `bg`，字色按亮度取黑白），不留一块空白。
没有图时也**不叠压暗层**（那时底色本身就是设计，再压一层黑只会把它弄脏）。

本地：层序 `[linear-gradient → url]`、`background-size:cover`、`justify-content:flex-end`、
文字块中心落在盒子的 **≈0.7** 处（`align="end"` 生效；这个数跟着文案长短走，不是定值）。

**Android 真机已验（单机单次，2026-11-30）**：白字压在图上看得清、压暗层正常显示 ——
「多层背景的第一层 = 压暗层」这条在读者端成立。**iOS 未验**（§35.17）。

#### ④ 一条跨能力的平台事实：style 值里**不能有引号**，`url()` 里**不能是外链**

这是 v5 实测里最贵的一个发现，超出预期：**微信会把整条 `style` 属性清空**（不是删掉一条声明），
连带丢掉 `background-size`、字色、内边距 —— 元素还在，但一点样式都没有。

| 写法（写在 `style` 里） | 草稿 API 回读 |
|---|---|
| `background-image:url(https://mmbiz.qpic.cn/…)` **不加引号** | ✅ 保留（微信还会改写成 `url(&quot;…/640?wx_fmt=png&quot;)` 并补上引号） |
| `background-image:url(&quot;https://mmbiz.qpic.cn/…&quot;)`（命名实体双引号） | ✅ 保留 |
| `background-image:url(&#x22;…&#x22;)`（**数字实体**双引号） | ❌ 整条 `style` 被清空 |
| `background-image:url('…')`（单引号字面量） | ❌ 整条 `style` 被清空 |
| `background-image:url(https://example.com/…)`（**外链**） | ❌ 整条 `style` 被清空 |
| `background-image:linear-gradient(…)`（纯渐变） | ✅ 保留 |
| `background-size` / `-position` / `-repeat` | ✅ 保留 |

这与 `core` 里 `unquoteFontFamily` 是**同一条规则的两个受害者**：主题写 `"PingFang SC"` 带引号 →
根节点整条 style 丢掉，所以那个函数把引号去掉了。定位到这一条花了半轮 ——
`:::hero` 第一次跑起来时本地截图完美，草稿回读却是 `style=""`。

防线两道，缺一不可：

1. **渲染期**：`url()` **一律不加引号**，`( ) ' " 空白 ; \` 转成 `%XX`（`poster.ts` 的 `encodeUrlForCss`）。
   于是 `rehype-stringify` 那种把 `"` 写成 `&#x22;` 的序列化永远碰不到背景图。
2. **发布前**：`relocate.ts` 除了改 `<img src>`，也搬 `background` / `background-image` 里的 `url(...)`
   （按括号配平切声明，`data:` URI 里的 `;` 不会被切碎），最后**再扫一遍**：还有非微信图床地址的背景图
   就记一条 `failed`，理由直说「草稿 API 会把整条 style 清空」。不留「本地全绿、真机白板」。

代价：背景图与正文图走同一条搬迁管线，**上传失败就是失败**（不是降级），且 relocate 多一次全树扫描。

**草稿 API 回读（v5 稿 b 段：A 段 `bg-layers` / `img-aspect`，B 段 `hero`）**：多层 `background-image`
（渐变在前 + url）连同 `background-size` / `-position` / `-repeat` 全部保留；`hero` 根元素的
**13 条声明逐条保留**；整篇取回正文里 `position` 出现 **0 次**；A 段属性级 **42/43**
（唯一“失败”的是有意留的 `position` 对照组）。

### 35.17 真机验证记录（v5：**Android 已回 / iOS 未验**）

v5 一条草稿覆盖三个新能力（标题 `[probe] 版式原语 v5（竖向折叠 / 图片比例 / 图上叠字）…`，
稿内首行有红框横幅写明「只需回三件事」）。**三件事都回了，三项全过**（2026-11-30）。

口径同 §35.15：**一个人、一台机、一次观察**（小米 HyperOS / 微信 Android 客户端，单机单次）。
换机型 / 换微信版本 / 换系统字号都可能偏，所以这是「Android 上这三项能用」的记录，
不是「任何平台都对」的结论 —— **iOS 未验**，不要按「都是 WebKit」推。

| # | 位置 | 看什么 | 结果（2026-11-30 · Android） | 没出现的失败信号 |
|---|---|---|---|---|
| 1 | F 段（`:::fold{height="200px"}`，14 行主创名单） | 手指在**框内**能不能往上滑到「特别鸣谢」 | ✅ 框内上滑到末尾，渐隐层**没拦住触摸** | 框内滑不动（页面跟着滚、框里不动）/ 底部那条渐变上拖不动，别处能拖（`pointer-events` 被过滤）/ 整块塌成内容全高 |
| 2 | G 段（G1 9:16 / G2 4:3 / G3 1:1 / G4 不给比例的对照） | 比例对不对、内容是**裁**还是**压扁** | ✅ 原图 900×1100 **被裁成 9:16，不是压扁** | 图被拉变形（人变胖变瘦、圆变椭圆）/ 比例没生效（G1 显示成偏方的原图）/ 图不见 |
| 3 | H 段（H1 正确层序 / H2 反序 / H3 居中 / H4 无图退化） | H1 的字认不认得出；**H2 的底图是否明显更亮** | ✅ 白字看得清、**压暗层正常显示** | 字看不清（压暗层没生效或不够）/ H2 与 H1 一样亮（层序没起作用）/ H4 是一块空白（退化没生效）/ H1 的图整块不显示（背景图没搬上素材库） |
| 4 | 任意位置 | 整页能不能左右晃、右侧有没有被裁（与 v4 同口径） | ✅ 不能晃、没被裁 | 能晃 / 右侧被裁 —— 这两个才算失败，**白边不算** |

最新 v5 草稿 `media_id`：`nVz53lbyIv91OYk-2B7NL-BPs9wfJ2XeEt3LflHY5gNbxH7EtwQKYUh8TTZ5Pt7O`。
注意：`probe-wechat-poster-css.mjs` 每次运行都会写**一条新稿**，以标题里的时间戳区分新旧 ——
上表对应的就是这条稿。

**这轮不用回答**：D 段（三块 vh 并排，一眼看即可）、E 段（v4 已验的出血阶梯）、A/B 段（属性存活自检）。
**Android 已验、不用再试**：见 §35.14 的清单（hscroll v2、`fill`、section 上的 `aspect-ratio`、
`z-index` 对普通块无效、`skew/rotate`、`writing-mode`、出血贴边 44），加上本节的三项。

**仍然没有数据的（缺数据就写「未验」，不要推测）**：

- **iOS（WKWebView）全部未验**（与既有原语同口径）：框内 `overflow-y` 滚、`object-fit`、多层背景、
  `pointer-events:none` 在 WKWebView 里都可能有差异，不要按「都是 WebKit」推。
- **`:::fold` 里嵌 `:::hscroll`**：结构允许，手势落点**未验** —— 见本节末「折叠里嵌横向画廊」。
- **`-webkit-overflow-scrolling`**：这轮**没有输出**它。早先查过，正文里出现的几处是微信自己的 weui CSS，
  不是作者可控的属性。真机若「能滚但很粘」再考虑 —— 它不在白名单里，要先实测。
- **折叠 + `edge` 出血**：`fold` 本轮没有 `edge` 参数（滚动容器 + 负外边距 + 裁切容易互相伤），没验就不加。

#### 折叠里嵌横向画廊：**结构允许，真机手势未验**

`::::fold` 里写 `:::hscroll` 渲染得出来，两层滚动区**轴不同**（fold 纵向 / 画廊横向），
本地 375px 几何互不干扰：

| 量 | 值 |
|---|---|
| fold 滚动容器 | 319×200，内容高 282（可滚 **82px**） |
| 里层画廊 | clientWidth 319 / scrollWidth 746（可滑 **427px**） |
| 整页 `scrollWidth` | **375**（= 视口宽，没被撑出整页横向滚动） |

退化形态也正常：画廊不写 `scroll` 时退成纵向图片流，fold 的内容高 1005、照样在框内滚。

**手指落点（横滑给谁、竖滑给谁）只能真机看 —— 未验**；iOS 全未验。所以口径是
「结构允许」，不是「能用」。

**唯一的坑是 `edge`**：`hscroll{edge="screen"}` 放进 fold 会被 fold 的 `overflow-x:hidden` 裁掉 ——
本地量到画廊根盒 `-22…397`、fold 可视窗口 `28…347`，左右**各被吃掉 50px**（首图被切）。
要出血就别把画廊放进 fold；`fold` 自身没有 `edge` 参数就是同一个理由。

### 35.18 出血块的 `max-width` 必须带 `!important`（读者端真夹子：右侧一条白边）

**症状（真机，主人报）**：海报版那篇草稿，**整篇右侧一条白边、左侧贴死 0**。不是某一屏，
是所有出血块都这样 —— 说明问题在它们共用的那条声明上。修了一条 `max-width` 就整篇好了。

**判决依据：读者端那条夹子的原文**（不是猜的，逐字抄自真文章页的样式表
`res.wx.qq.com/mmbizappmsg/.../tencent_portfolio_light.*.css`）：

```css
.rich_media_content *{max-width:100%!important;box-sizing:border-box!important;word-wrap:break-word!important}
.rich_media_content{color:rgba(0,0,0,.9);overflow:hidden;text-align:justify;...}
```

四条都关键：

| 事实 | 后果 |
|---|---|
| `*` 而不是 `section` | 正文里**每一层**元素都被夹，不只是直接子块 |
| `max-width:100%!important` | 行内不带 `!important` 的声明**必输**（行内只赢「同重要级别下的特异性」） |
| `box-sizing:border-box!important` | 夹的是**边框盒**，块自己的 `padding` 也救不回来 |
| `overflow:hidden`（在容器上） | 裁切框决定了出血能不能到屏幕边（见本节末「夹具陷阱」） |

**为什么以前判断错了**：§35.10 结尾原先写「不用 `!important`：非 `!important` 时行内声明本来就赢」，
只对了半句 —— 漏掉了**对面是不是 `!important`**。而同一份产物里就有现成的 A/B：`hscroll` 轨道写的是
`max-width:N% !important`（Android 真机横滑正常），出血块写的是 `max-width:200%`（真机漏白）。
一份产物、两种写法、两种结果，当时没把这两行并排看。代价是一次真机往返。

**为什么是「单边」而不是「左右各缩 22」（这条不查清就只是把症状盖住）**：

夹子把 `width` 从「容器宽 + 2×出血」压到「容器宽」（= 包含块的宽度）之后，这个块就进入了
**过度约束**状态：`margin-left`、`width`、`margin-right` 三个值都算得出来、且都不是 `auto`，
方程不成立。CSS 2.1 §10.3.3 规定这时**丢掉 `margin-right` 的指定值、反算它**（`direction: ltr` 时丢的是右边那个）：

```
margin-left(-22) + width(CB) + margin-right(?) = CB   →   margin-right(实测使用值) = +22
```

所以：**`margin-left` 的负值照旧生效**（左边继续出血、贴死屏幕边），
**`margin-right` 被改写成正值**（右边不吃出血，反而让出一条）。左右不对称是**规范规定的**，不是浏览器抽风。

两个顺带被否掉的候选：

- **不是 `box-sizing` 的相互作用** —— 读者端自己把 `box-sizing:border-box!important` 压上去了，
  和我们的声明无关；`:::screen` 本来就声明 border-box，一样漏白。
- **不是「一个 margin 生效、一个被忽略」** —— 两个都参与了计算，被改写的是 `margin-right` 的**使用值**。
  注意：`getComputedStyle().marginRight` 仍然是 `-22px`（**计算值没变**），拿计算值查不出这个问题，
  **只有几何能量出来**（左侧 `0`、右侧 `346`，画布 `390`）。

**白边宽度**：夹到容器宽时是 `chrome + edge`（chrome = 读者端两侧留白，§35.15 标定 22；
edge 就是块自己的出血量）。本地量到 chrome 20 → 42px，chrome 22 → 44px。
主人量的「1200 设备像素宽、右白 60」与这个数**不成比例**（DPR 与截图缩放都没有记录），
所以那个绝对值不拿来当验收数据 —— **验收判据是「两侧都贴死 / 白边 0」**。

**修复**：`bleedMaxWidth()` 返回 `200% !important`（`components/src/components/poster.ts`）。
覆盖面逐个确认过，横向出血的组件**共 5 个，全部覆盖**（v6 起 `:::overlap{edge}` 也算一个）：

| 组件 | 为什么会漏白 |
|---|---|
| `:::bleed` / `:::screen` / `:::split` / `:::hero` | `margin-left` + `margin-right` 都是 `-inset` |
| `:::hscroll{edge}` | 同上（注意它的**轨道**早在 §35.10 就有 `!important`，漏的是根节点这条） |
| `:::overlap` | 不在范围内（**v6 之前**）：它只有纵向负 margin（`pull`），本来就不横向出血。REPORT 里那条「overlap 只能到正文容器边」是缺 `edge` 参数的已知缺口，与这条夹子无关 —— **v6 加了 `overlap{edge}`（§35.19 ②），它现在是第 5 个出血原语，同样走 `bleedMaxWidth()`** |
| `:::col{pull}` | 不在范围内：`pull` 是 flex 行内向左压进前一列，不是对容器出血 |

**本地验证（全是 Chromium，不能当真机结论）**：

| 组 | 产物 | 夹子 | 12 个出血块边界 | 右侧白边 |
|---|---|---|---|---|
| A | 修复前（`max-width:200%`） | 不夹 | 0…390 | 0 |
| B | 修复前 | 真规则 | 0…346（`max-width` 计算值 `100%`） | **44** |
| C | 修复后（`200% !important`） | 真规则 | 0…390（计算值 `200%`） | 0 |
| D | 草稿 `draft/get` 回读正文 | 真规则 | 0…390 | 0 |

A/B 说明「本地一直是绿的，因为本地没有那条夹子」；B/C 是唯一的因果证据；D 说明「发出去再取回」也不会退化。

**草稿 API 回读**：正文里 `max-width:200% !important` **13 处逐字存活**
（12 个出血块 + `hscroll` 根节点），不带 `!important` 的 `max-width:200%` **0 处**；
`draft/get` 回读 13 / 本地 13、`margin-left:-22px` 12 / 12、`box-sizing:border-box` 26 / 26 全对。
这是 §35.10 那条 `preserveImportant:true` 的复验 —— 它一旦被关掉，`!important` 会在内联阶段被无声抹掉，
症状和这次一模一样。

**夹具陷阱（给后来做本地复现的人，别再踩）**：读者端的 `overflow:hidden` 裁切框在**哪个元素**上，
决定了出血能不能到屏幕边。

- 桌面版文章页把 chrome 做成父级 `#page-content` 的 `padding:20px`，而 `.rich_media_content`
  自己是 350 宽的裁切框 → 出血块**两侧各被裁 20px**（本地量到 `-2…392` 但可见只有 `20…370`）。
  照这个结构出图，会得出「修了也白边」的错误结论。
- 主人看到的「左边贴死 0」反证**手机端的裁切框是整屏宽**、chrome 在更外层（或就是这个裁切框自己的 padding）。
  本地复现要把 chrome 放在**裁切框自己的 `padding`** 上，才和手机一致。

**平台**：Android 已报症状并修（**机器/版本未记全**）；**iOS 未验**。
新草稿的复验口径：整篇左右两侧都贴死、无白边；页面不能左右晃。

**对应草稿**（草稿箱里按标题分辨，旧稿**不删**，§29）：

| 标题 | 实现 |
|---|---|
| `我给公众号排版写了个 MCP 工具` | 修复前（整篇右侧白边） |
| `我给公众号排版写了个 MCP 工具（修白边）` | 修复后，待真机复验 |

### 35.19 v6：真文章实测出来的五处缺口（`board` / `overlap{edge}` / `hscroll{aspect}` / `image{gap}` / `screen{text-pad}`）

这一节的东西不是想出来的，是一次**真文章逐屏排版**撞出来的（12 屏海报稿，报告在
`$STYLEWX_WORKSPACE/out/poster-article/REPORT.md` §2）。每条都是「当时的绕法」→「缺的是什么」→「现在怎么给」。
五个新参数全部**缺省退化**：不给它们，0.8.1 的渲染结果一个字节都不变（守法和证据见本节末）。

| # | 当时怎么绕的 | 真正缺的 | v6 给的参数 |
|---|---|---|---|
| ① | 在 `:::hero` 里嵌一层 `:::screen` 当底部字幕带 | 一块**贴满宽度、可定位、不透明**的文字板 + 背景定位 | `hero{board board-bg board-fg board-pad}` + `hero{bg-position}` |
| ② | 外面套一层 `screen{pad=0 edge=screen}` 让 overlap 吃到内宽 | `overlap` 自己的横向出血 | `overlap{edge}` |
| ③ | 为版式换图（把 1.72 那张换成 1.60 的） | 画廊里的图统一比例 | `hscroll{aspect}` |
| ④ | 把列底色设成和截图纸色一样把它藏掉（巧合） | `:::image` 的下外边距可去 | `image{gap}` |
| ⑤ | 手算 `hscroll{edge="26"}` 去抵消 `screen{pad}` | 容器内边距 / 内容内边距拆成两个参数 | `screen{text-pad}` |

> 本节的两个参数（`board` / `bg-position`）与另外三个新参数**都没上过真机**：
> Android 与 iOS 都未验。它们用的全是已验证保留的声明，但「验证过声明」不等于「验证过这个组合」（§35.10 的教训）。
> 已验的旧结论照旧写在本节引用它的地方，不因为本轮改动而升级。

#### ① `hero{board}` + `hero{bg-position}`

**症状**：封图自带标题字时，`hero` 再叠大字 → 两层字在同一处打架
（`out/poster-article/evidence-hero-bigtype-01.png` / `-02.png`）。
`aspect` 只能把盒子改宽（上下裁）或改高（左右裁），**没有任何参数能「只取图的上半幅」**；
`pad` 只能撑内边距，做不出一条满宽色带。当时的绕法是「整幅图不裁切 + 底部用嵌套 `:::screen` 做字幕带」。

**实现**：板就是**正文自己**。`layoutBody` 的正文容器拿四样东西：

```
align-self: stretch            ← 贴满宽度（不是 width:100%，见下）
background-color: <板底色>      ← 默认取块的底色
padding: <board-pad>           ← 默认 = pad，所以开板只改色带的「范围」，不改文字缩进
margin-left/right: -<pad 的左右值>   ← 抵消容器内边距 → 色带贴到块的左右边
margin-top / -bottom: 贴边那一侧再抵消一次   ← align=start/end 时色带贴到块的顶/底
```

三个坑：

- **贴满宽度不能用 `width:100%`**：百分比按**包含块的内容盒**算，而负外边距只挪位置、不改宽度 ——
  于是 `width:100%` 得到的是「宽 = 容器宽 − 两侧 pad、左边界被推到 0」，右侧短一截。
  要贴满只能用 flex 的 `align-self: stretch`。本地实测（`tmp/poster-gaps/board-stretch.mjs`，
  `pad="28px 24px"`，两块除这一条外逐字相同）：
  `width:100%` → 文字板 **`0…342`**（右侧短 48px）；`align-self:stretch` → **`0…390`**。
- **板必须是正文自己，不能是兄弟层**：`position` 被过滤，兄弟层要么靠负外边距抬上来（那就要知道上一块多高），
  要么靠 `transform` —— 两条都比「正文自己带底色」更脆。正文带底色之后文字仍在普通流里，
  可搜、可选中、可改，且**不需要压暗层也读得清**（板是不透明的）。
- **`board="top"` 只覆盖文字位置，不碰压暗方向**：`scrim` 的方向仍绑在 `align` 上（REPORT §2 ⑩ 的已知缺口，
  本轮**没动**）。想让「板在顶部、下半幅更暗」就写 `board="top"` + `align="end"` + `scrim=…`。

**`bg-position`**：只收 CSS 关键字（`center` / `top` / `50% 20%`），走 `cssKeyword()` 白名单
（字母数字 `% . , -` 空白）。挡的是两条实测过的雷：样式值里带引号 → 微信**整条 style 被清空**（§35.16 ④）；
带 `;` → 一条声明变两条。写歪了**忽略并报诊断**，不退化成「什么都不输出」。

**本地几何**（390 画布，读者端 22px chrome，`tmp/poster-gaps/hero-board.mjs`）：

| 写法 | 文字板 | 板底色 | 结论 |
|---|---|---|---|
| 修复前（大字直接压图） | `26…364`，无底色 | 透明 | 两层字打架，读不清 |
| `board` + `board-bg=纸白` | **`0…390`**，上沿 19.45、下沿 165.95（= 块底） | `rgb(241,239,232)` | 贴满、贴底、不透明 |
| `board="top"` + `aspect="47/16"` + `bg-position="center top"` | `0…390`，上沿 0、下沿 73.5 | 不透明 | 只露图的上半幅 |
| 同上，只把 `bg-position` 换成 `center bottom` | 同上 | 同上 | **背景位置真的起作用**（对照组） |

**未验**：`board` / `bg-position` **没上过真机**（Android 与 iOS 都未验）。它用的全是已验证保留的声明
（`background-color` / `padding` / 负 `margin` / `align-self`），但「验证过声明」不等于「验证过这个组合」——
所以本节不写「已验」。

#### ② `overlap{edge}`

**症状**：压在全幅图上的卡片左右各缩 22px（bleed `0…390`、overlap `22…368`），看起来像对齐失误。

**实现**：与 `:::bleed` **同一份** `bleedInset()` + 同一条 `bleedMaxWidth()`（`200% !important`）。
出血原语因此从 4 个变 5 个（§35.18 那张表的范围也要跟着扩一格）。
**必须走 `!important`**：PR #10 刚证明读者端的 `.rich_media_content *{max-width:100%!important}` 会夹住
任何不带 `!important` 的 `max-width` —— 症状是单边漏白，不是整体缩。

**本地实测**（`tmp/poster-gaps/render-gaps.mjs`，第 10 屏）：`overlap` 从 `22…368` 变成 **`0…390`**，
`max-width` 计算值 `200%`，`margin-left/right` 都是 `-22px`。

#### ③ `hscroll{aspect}`

**症状**：4 张图 3 张 1.60、1 张 1.72，`item` 是**定宽** → 带子下沿出台阶（差 5.34px）。
当时的「解法」是换图，那等于为了版式挑图。

**实现**：每张 `<img>` 上加 `aspect-ratio` + `object-fit:cover` —— 与 `:::image{aspect}` **同一条路线 A**
（`<img>` + `aspect-ratio`，不是背景图；理由见 §35.16 ②：只有 `<img>` 有 `alt` 与点击看大图）。
比例走 `ratioOf()`，**不写死任何比例常量**；退化形（不写 `scroll` 的纵向图片流）也吃同一个比例。

**本地实测**：四项盒子比例全是 **1.6**（声明 `8 / 5`），下沿极差 **0px**（修复前 5.34px）；
`object-fit: cover` 逐项都在 —— 第 4 张原图 1.72 是被**裁**的，不是压扁。

**未验**：`hscroll` 的横滑本身是 **Android 已验 / iOS 未验**（§35.14）；但 `aspect` 这个新参数没上过真机。

#### ④ `image{gap}`

**症状**：`:::image` 的下外边距写死成 `spacing.block`（16px），放进拼贴列时图下方**永远留一条列底色**。
当时的绕法是把列底色设成和截图纸色一样（≈`245,243,237`）把它藏掉 —— 那是巧合，不是设计。

**实现**：`gap` 参数，默认仍是 `palette.blockGap`（退化零差异）。

**这条踩了一个坑，记下来（它差点带着错上真机）**：只改**图片包层**的下外边距是**不够的**。
主题的 `img { margin: 0 auto 16px }` 会被 juice **内联到 `<img>` 上**，而图片包层没有 `padding` / `border`，
于是那 16px 从包层底部**塌出去** —— 本地实测（`tmp/poster-gaps/probe-gap-ab.mjs`）：

| 写法 | 包层 `margin-bottom` | 图下沿到列底 | 结论 |
|---|---|---|---|
| 不写 `gap` | `16px` | 16px | 有一条列底色 |
| `gap="0"`（只改包层） | `0px` | **16px** | **一样有**，参数等于没生效 |
| `gap="0"`（同时把 `img` 的 `margin-bottom` 归零） | `0px` | **0px** | 真的贴死 |

所以 `gap` **显式给出**时，还要在 `<img>` 上加一条 `margin-bottom:0`（只归零下边距，
不动四边 —— 主题给的左右 `auto` 与上边距保持原样）。没给 `gap` 时一条声明都不加，旧产物逐字节不变。

顺带两个同类小坑：

- **裸数字**：`gap="24"` 拼进 `margin` 是无效声明（`margin:0 0 24`）→ 走 `lengthOf()` 补成 `24px`。
  但 `lengthOf()` 把 `0` 当「没给」，而 `0` 正是「贴死」那个写法 → `0` 要单独处理。
- **反例**：`screen` 里的图（第 12 屏那个 `:::image{aspect=8/5}`）仍然留着 36px 的包层高度，
  因为它的图是 `8/5` 定高、主题的 16px 下边距在**包层里**撑出了空隙 —— 那一段是**有意的块间距**，
  不在本条范围内（本条只管「拼贴列里贴死」）。

**本地实测**（第 09 屏与附录 A/B 两组）：图下外边距 `16px → 0px`，图下沿到列底 `16px → 0px` —— 那一条列底色没了。

#### ⑤ `screen{text-pad}`

**症状**：`pad` 一身二职。出血屏里 `pad="52px 0"` 能让画廊铺满，但标题第一个字也贴到屏幕边；
把 `pad` 给回 26px，画廊就得再写 `hscroll{edge="26"}` 手动抵消。**多一个手算常量，就多一处会锈的地方。**

**实现**：`text-pad` 是**内容内边距**，按标签加在正文的**文字块**上（`p` / `h1..h6` / `ul` / `ol` /
`blockquote` / `pre` / `table` / `figure` / `dl`），并且：

- **整棵跳过嵌套组件子树**（`data-swx` 标记）—— `:::card` 自带底色与内边距，硬塞一层 padding 会破版；
- **跳过只包一张图的包层** —— 否则图会被缩进去，正好和「图铺满」相反；
- 眉标 / 标题 / 副标题三块 chrome 也各拿一份（它们不是正文，但也算「字」）。

**代价说清**：这是**按标签**判断，不是按语义。直接写进正文的嵌套组件（`:::card` 等）不吃这条 padding，
会贴着屏边 —— 要它有留白就把 `pad` 的横向给回去。这是「图铺满 + 字不贴边」这个组合的必然代价，
不是漏做。

**本地实测**（第 06 屏）：`pad="52px 0"` + `text-pad="0 26px"` → 画廊左偏移 **0**（贴满）、
标题文字左偏移 **26**（不贴边）。修复前是「画廊 `-22`、标题 `26`」，且要靠 `hscroll{edge="26"}` 硬凑。

#### 退化：怎么证明「不给参数时一个字节都不变」

单测守不住这件事（单测只覆盖写到的用例），所以做了**跨版本逐字节比对**（`tmp/poster-gaps/render-all.mjs`）：

- 基线 = 本分支的父提交 `088ba7c`（PR #10 的头，已发布 0.8.1 的渲染行为）；
- 样本 = 工作区里全部 20 篇文章 + 3 篇覆盖全部版式原语 / 图片变体 / 老组件混排的样本；
- 交叉 36 套预置主题 → **828 份**渲染产物；
- 结果：`head.json` 与 `base.json` **逐字节完全相同**（比对脚本只比 HTML 字符串，不含路径与标题）。

同一批产物再在本地 Chromium 里逐屏截图比字节（`gaps/before-*` vs `gaps/after-*`，12 屏 + 整页）：
**13 张 PNG 全部相同**。

#### 用参数重排的那四屏（证明参数真能用上）

`$STYLEWX_WORKSPACE/articles/stylewx-推文-海报版-v6.md`（原稿 `stylewx-推文-海报版.md` 一字未改，另存一份）：

| 屏 | 原稿的绕法 | v6 的写法 | 量到的差别 |
|---|---|---|---|
| 01 | `hero` 里嵌一层 `:::screen` 当字幕带 | `hero{board board-pad="20px 26px 14px"}` | 少一层容器；文字板 `0…390`、下沿贴块底 |
| 06 | `screen{pad="52px 26px 44px"}` + `hscroll{edge="26"}` | `screen{pad="52px 0 44px" text-pad="0 26px"}` + `hscroll{aspect="8/5"}` | 手算的 `edge="26"` 没了；四项下沿极差 **0px** |
| 09 | 列底色凑成截图纸色把它藏掉 | `:::image{gap="0"}` | 图下那条列底色 `16px → 0px`（**但第一版是假修，见 ④**） |
| 10 | `screen{pad=0 edge=screen}` 套 `bleed{edge=false}` + `overlap` | 外层 `screen` 整层删掉：`bleed{edge="screen"}` + `overlap{edge="screen"}` | overlap `22…368` → **`0…390`** |

截图：`out/poster-article/gaps/v6-01…13.png`（逐屏）+ `v6-full.png`；对照 `before-*`（原稿）/ `after-*`（原稿 + 新代码，
证明退化）/ `hero-board.png`（① 的 A/B/C/D 四联）。

#### 一条教训：单测全绿不等于参数生效

`image{gap}` 第一版**单测全绿、逐字节退化比对也全绿**，但它没干活 —— 单测断言的是
「包层 `margin-bottom` 是 0」，而真正决定「图下有没有那条列底色」的是**图自己**的下边距（主题内联进去的 16px）。
两个量不是同一个东西，单测量错了对象。

抓到它靠的是**按手机视角把几何量了一遍**（`tmp/poster-gaps/probe-gap-ab.mjs`：A/B 两组的高度与
「图下沿到列底」逐项打出来），一看 A 与 B 完全相同就知道参数没生效。

所以这五条参数的验收口径是：**每条都要有一条「量几何」的证据**，不是只有「声明在不在」与「字符串对不对」。
已有的几何证据：① 文字板 `0…390` / `bg-position` 的 A/B 取景差；② overlap `0…390`；
③ 四项下沿极差 `0px`；④ 图下沿到列底 `16px → 0px`；⑤ 画廊 `0` 与字 `26`。

#### 已知但本轮没做（REPORT §2 的 ⑥–⑩）

列进报告即可，本轮**不动**，因为它们都不是「绕不过去」的硬伤：

| # | 缺口 | 现状 |
|---|---|---|
| ⑥ | `screen` 的 recolor 只改字色、不改 `code` 的底色 | **已修，见 §35.20**（v6 之后这一轮做的，`code-tone` 参数） |
| ⑦ | `vtext` 没有自动高度 / `skew` 连字一起斜 | `vtext{height}` 写小了会换列；`screen{skew}` 没有 counter-skew 写法 |
| ⑧ | `fold` 只有一种渐隐色 | 浅色长图放深色屏里会被渐成一条脏灰 |
| ⑨ | `hero` 的压暗方向绑在 `align` 上 | 想要「上亮下暗」只能整体换 `align`，`scrim` 没有方向/起止位置（`board` 能绕开可读性问题，但不等于修好了它） |
| ⑩ | 两个闸门对海报版面口径不一致 | `validator` 的 `line-height:0` 误报；`review_article` 的 `hierarchy` 对海报版式是盲的 |

### 35.20 色块里的 `code` 药丸：跟随色块（REPORT §2.1 ⑥）

**症状**（真文章实测，`$STYLEWX_WORKSPACE/out/poster-article/REPORT.md` §2.1 ⑥）：深色主题的
行内 `code` 是「深底 + 亮蓝字 + 描边」的药丸。放进纸白色的 `:::screen{bg="#f1efe8" fg="#14181f"}`
里**还是深底药丸**（第 03 / 05 / 09 屏）。看着勉强像标签，但那是**巧合**，不是设计。

**根因**：`recolorText()` 只改 `color`。`code` / `pre` 在 `RECOLOR_SKIP` 里（怕把字涂成看不见的色），
而药丸是**自带底色**的盒子 —— 底色 / 描边留在主题那一条上，于是「浅底 + 深药丸」。

**判据**：药丸的配色必须由色块决定，且**字与药丸底的对比度 ≥ 4.5:1**（WCAG AA 正文级）。
「浅底浅字」比原来的深底药丸更糟，所以这条是**硬保证**，不是尽量。

#### 算法（全用实色 hex，不靠 alpha）

微信端 alpha 表现不稳（AGENTS 铁律⑩是同一类问题：低透明暖色与底色混色必脏），所以混色在这里
**算完再写死**，不交给读者端渲染器。三档，按顺序退化：

| 步 | 式子 | 干什么 |
|---|---|---|
| ① | `药丸底 = mix(块底, 块字色, 0.12)` | 块底的**同源**变体：深屏变浅一档、浅屏变深一档（0.12 是 GitHub 行内代码那一档的可见度） |
| ② | 若 ① 的对比度 < 4.5：`药丸底 = mix(块底, 反射(块字色), 0.12)` | 改往字色的**反方向**偏，幅度不变 —— 离字色更远，对比度反而变大 |
| ③ | 药丸字 = 块字色；若 ② 也救不回来，往黑/白推（5% 一档，够用就停） | 最后一道兜底。任何颜色与黑或白都 ≥ 4.58:1（亮度 0.179 是最差点），所以**一定收敛** |
| ④ | `描边 = mix(药丸底, 块字色, 0.22)` | 与底色同源，比底色那一档（0.12）重、比「明显描边」轻 |

`反射(x) = 2 × 块底 − x`（逐通道，越界夹到 0–255）。② 是**为什么不能只往一个字色方向偏**的答案：
蓝底 `#4d7fe8` + 近黑字 `#08111f` 这一屏，作者自己的正文就只有 **4.14:1**（作者的选择，我们不替他改），
往字色偏会掉到 **3.6:1**；改往反方向偏是 **5.71:1**，而且**字色一个字都不用动**。

`pre`（代码块）里的 `<code>` 整个子树不碰：那里的 `background-color:transparent` 是主题的
`pre code` 重置（`theme/src/compiler.ts`），再上一层药丸色会在代码块里画出一个多余的小框。

#### 实测出来的色值（dark-code + v6 真文章，深屏 / 浅屏 / 中间调各一）

| 色块 | 派生药丸底 | 药丸字 | 描边 | 字/药丸对比度 | 药丸/块底 |
|---|---|---|---|---|---|
| 浅屏 `#f1efe8` + `#14181f`（纸白，03 / 05 / 09 屏） | `#d6d5d0` | `#14181f` | `#ababa9` | **12.11:1** | 1.28:1 |
| 深屏 `#0b0f16`（未给 fg → 取白） | `#282c32` | `#ffffff` | `#575a5f` | **14.03:1** | 1.37:1 |
| 中间调 `#4d7fe8` + `#08111f`（12 / 13 屏，走了 ②） | `#558ceb` | `#08111f` | `#4471be` | **5.71:1** | 1.15:1 |

「药丸/块底」那一列不需要大：GitHub 的行内代码底与白底只有 1.05:1，照样看得见。
药丸是**提示**，不是按钮 —— 抢了字就不是行内代码了。

#### `pre` 为什么不跟着走（写清理由，不是漏做）

代码块是**整块深底 + 语法字色**的一对，语义上更像独立组件（截图里的代码面板），不是「正文里的一段字」：

1. 主题把 `pre` 与 `code` 的配色当一对用（dark-code：`pre` 底色 `#1e1e1e`、`code` 字色 `#c9d1d9`）；
   只换 `pre` 的底色会把这一对拆开，但没有对应的「语法色板上另一套」可换 —— 那是主题级的事，不是色块级的事。
2. `pre` 的底色是**阅读面**（读者在上面读代码），换成一个浅底后，代码块里那行被 `pre code` 重置成
   `color: inherit` 的字就落在一个没人算过对比度的底上 —— 于是又回到「浅底浅字」那个更糟的结果。
3. 反过来的观感是**对的**：蓝屏上的一块深色代码卡（`cmp-06-root13.png`）看起来是故意的，
   而蓝底上一枚深色药丸看起来是事故。区别不在颜色，在**尺度** —— 整块 vs 一枚。

要改代码块的配色就改主题（`packages/theme`），别在色块里改（§35.2 的分工）。

#### `code-tone` 与默认值

参数只有一个：`code-tone="inherit | keep"`（`:::screen` / `:::col` / `:::overlap` 都有）。
写歪了报诊断并按 `inherit` 处理。

默认 `inherit`，且**只在色块给了显式 `bg` 时**才派生。两条一起才成立：

- **显式 `bg` 是唯一触发条件**：那是作者明确指定过这一块的配色（`:::screen{bg="#f1efe8" fg="#14181f"}` 这类），
  药丸跟随它是设计意图。`tone=` / `variant=` 的底色由主题决定，0.8.2 已发布的稿子全是那一档，
  跟着改就等于让老文章视觉突变 —— 那正是默认值不许做的事。
- 所以「默认不会让已发布文档突变」不是靠默认值挡住，而是靠**触发条件**挡住；`keep` 是给
  「我就要主题那枚深药丸」的作者留的逃生口（也用于 A/B 对比）。

底色半透明 / 解析不了时**不猜**：退回主题配色并报一条 warning（实色药丸算不出来，
背后的颜色我们不知道）。作者字色不够看、被自动推过时也报一条 warning，把最终色值写进消息里。

#### 退化证据（跨版本逐字节比对）

基线 = 父提交 `778b02a` 的构建产物；样本 = 真文章 v5 / v6 + `examples/poster-layout.md` +
`examples/component-showcase.md` + 一份覆盖「显式 bg / 只给 bg / tone 档 / col / overlap / pre 里的 code /
嵌套组件里的 code / 半透明底」的矩阵；交叉 **36 套预置主题 → 180 份产物**（`tmp/code-tone/capture.mjs`）。

| 口径 | 结果 |
|---|---|
| 同版本跑两次（**先校准尺子**） | 180/180 逐字节相同 |
| 剥掉 `code` 的 `style` 后整篇比对 | **180/180 完全相同** —— 除药丸样式之外，一个字节都没动 |
| `example-showcase`（无显式 bg） | 36/36 **整篇逐字节相同** |
| 变化的 `code` 个数 | v6 `18/19`（唯一没变的是 `pre` 里那个）、例子 `1/57`、矩阵 `6/13`（tone 档 3 个 + `pre` 1 个 + 嵌套卡片 1 个 + 半透明 1 个 **没变**） |

这份比对刻意把「正对照」放进去了：矩阵里有显式 `bg` 的那 6 枚**必须**变，否则说明尺子测不出东西
（§35.19 那条「单测全绿不等于参数生效」的教训）。

截图：`$STYLEWX_WORKSPACE/out/poster-article/code-tone/`（`cmp-01-root3` / `cmp-03-root5` /
`cmp-04-root9` 是任务点名的 03 / 05 / 09 屏，另加 `cmp-02-root4` / `cmp-05-root12` / `cmp-06-root13`
两组蓝屏；`before-*` / `after-*` 是逐屏原图）。同一批截图里 `document.scrollWidth` 仍是 **390** —— 没引入横向溢出。

**未验**：真机（Android / iOS 都未验）。这一轮只验了本地 Chromium 的计算样式与几何，
用的属性（`background-color` / `border-color` / `color`）本来就在白名单里，但「属性保留」不等于
「这个组合在真机上好看」（§35.10 的教训）。要等主人拿手机看一遍。
