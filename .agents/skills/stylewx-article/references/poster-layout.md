# 版式原语：参数、真机结论、陷阱

SKILL.md 只讲「什么内容配什么构图」，这里讲怎么写对。
可抄的完整样板在 `examples/poster-layout.md`（整幅图屏 / 色块标题屏 / 图+文拼贴）；
取舍与实测过程在 `docs/design/poster-layout.md` §35。

**参数名的唯一事实来源是 `packages/components/src/catalog.ts`**（`list_components` 返回的同一份），
下表照抄它。参数名一律 kebab-case：写 `textPad` 会被解析成 `textpad` 后**静默忽略**
（未知参数不报诊断、不拦发布，只是没效果）。拿不准就 `list_components` 查，不要猜。

## 平台口径（先读这一段，再决定敢不敢用）

| 记号 | 含义 |
| --- | --- |
| ✅ Android | 小米 HyperOS / 微信 Android 客户端上真人验过 |
| ⚠️ 仅本地 | 草稿 API 逐属性存活 + 本地 Chromium 几何对，读者端没跑过 |
| ❌ iOS | 一次都没上过 iPhone |

- 「✅ Android」是**一个人、一台机、一次观察**，不是跨机型常量。换机型 / 换微信版本 / 换系统字号都要重新确认。
- **iOS（WKWebView）全部未验**，连基本形态都没验。不要按「都是 WebKit」推测可用性。
- 「本地能滚 / 本地能叠 ≠ 读者端能」。`hscroll` v1 两项本地验收全绿，真机就是滑不动（§35.10）。

`tone` 只认 7 个名字：`primary` / `success` / `warning` / `danger` / `info` / `neutral` / `dark`。
写别的**静默回退到 `primary`**。

---

## `:::bleed` —— 全幅块

去掉左右内边距，内部图片铺满。整幅图屏的地基。

| 参数 | 取值 | 默认 | 说明 |
| --- | --- | --- | --- |
| `edge` | `true` / `screen` / 像素 | `false` | `true`=贴正文内框（主题页边距）；`screen`=贴屏幕边（页边距 + 读者端 chrome 22）；数字=显式像素，超 56 自动收敛并报诊断 |
| `fill` | `true` / `screen` / `svh` | `false` | 一屏高度：`min-height:100vh`+`100dvh`；`svh`=只出 `100svh` |
| `pad` | css 长度 | `0` | 容器内边距（它本来就是「去内边距」的容器） |
| `gap` | css 长度 | 主题块间距 | 容器下外边距 |
| `radius` | css 长度 | `0` | 圆角 |
| `bg` | 颜色 | — | 底色 |
| `frame` | boolean | `false` | 发丝描边 |
| `flush` | boolean | `true` | 清零内部**裸图片**（Markdown `![]()`）的外边距/描边/圆角；`:::image` 子树不动 |
| `clip` | boolean | 有 `radius` 时 `true` | 裁切超出圆角的内容 |
| `trim` | boolean | 同 `clip` | 抵掉最后一块的下外边距（有圆角/描边后容器成 BFC，边距不再折叠） |

平台：`edge` / `fill` ✅ Android（`edge` 贴边标定 44px）；`radius` / `frame` / `clip` / `trim` ⚠️ 仅本地。

- `edge="true"` 贴的是**正文内框**（主题 pagePadding，四档 20/22/24/28）；`edge="screen"` 才是屏幕边
  = pagePadding + 22。22px 页边距的主题得 44，24px 得 46，两个数都对。
- 全幅图用裸 `![]()`（会被铺平）；要圆角、图注、点击看大图就换成 `:::image`，或给容器 `flush="false"`。
- 用 `::::canvas` 整页包裹时页边距落在画布上，主题值取不到 → 出血要显式给像素：`:::bleed{edge="28"}`。

## `:::screen` —— 一屏一个底色

整屏色块，内部能嵌任意组件。一屏一构图的主力。

| 参数 | 取值 | 默认 | 说明 |
| --- | --- | --- | --- |
| `variant` | `solid` / `soft` / `outline` / `gradient` | `solid` | 色块形态 |
| `tone` | 7 个 tone 名 | `primary` | 配色 |
| `bg` | 颜色 | — | 显式底色（给了就不继承主题字色，按亮度取黑或白） |
| `fg` | 颜色 | — | 显式字色 |
| `pad` | css 简写 | `44px 26px` | **容器**内边距（底色的边界） |
| `text-pad` | css 简写 | 不加 | **内容**内边距，只加在文字上（标题/副标题/正文段落），图片与嵌套组件不吃 |
| `min-height` | css 长度 | — | 最小高度（配 `valign` 做整屏构图） |
| `fill` | `true` / `screen` / `svh` | `false` | 一屏高度，与 `min-height` 同时给时它生效 |
| `aspect` | 比例（`9/16`） | — | 用比例算高度 |
| `skew` / `rotate` | number（deg） | — | 斜切 / 旋转；四角会溢出原盒 |
| `align` | `left` / `center` / `right` | `left` | 水平对齐 |
| `valign` | `center` / `start` | `center` | 垂直方向 |
| `edge` | 同 `:::bleed` | `false` | 左右出血 |
| `radius` / `gap` | css 长度 | `0` / 主题块间距 | 圆角 / 下外边距（两屏相连给 `0`） |
| `eyebrow` / `title` / `subtitle` | text | — | 眉标（小字大字距）/ 标题 / 副标题 |
| `title-size` | css 长度 | `26px` | 标题字号 |
| `recolor` | boolean | `true` | 把正文（含 Markdown 标题/段落）统一改成色块字色；嵌套组件子树不动 |
| `flush` | boolean | `true` | 把内部裸图片铺平（`:::image` 不受影响） |

平台：`fill` / `aspect` / `skew` / `rotate` ✅ Android；`text-pad` ⚠️ 仅本地；色块本体与 `recolor` ⚠️ 仅本地。

- 正文不继承色块字色：主题的 `p { color }` 被内联到元素上，继承永远输 —— 所以有 `recolor`。
  它**跳过嵌套组件的整棵子树**（`:::card` 自带浅底配色，涂白就是白底白字），所以卡片自己带配色是对的。
- `pad` 一身二职（容器的留白 + 内容的缩进）→ 要「图铺满、字不贴边」时，`pad` 只留竖向、横向交给 `text-pad`：
  `pad="52px 0" text-pad="0 26px"`。不要再用 `hscroll{edge="26"}` 手算抵消。
- `skew` / `rotate` 的四角会溢出原盒，**别用在出血块上**（会让读者端页面能左右晃）。

## `:::overlap` —— 压住上一块

负 `margin-top` 往上收，把本块压进上一块。用来消掉「图与下一块之间的白缝」。

| 参数 | 取值 | 默认 | 说明 |
| --- | --- | --- | --- |
| `pull` | `auto` / number | `0`（普通流式） | 向上收进多少：`auto`=一个块间距（正好抵掉上一块的下外边距）；数字=像素 |
| `edge` | 同 `:::bleed` | `false` | 横向出血（与 `:::bleed` 同一套算法） |
| `z` | number | — | `z-index`。要压住**前面**的图时才需要；普通块流里 `z` 不生效 |
| `gap` | css 长度 | `0` | 本块下外边距 |
| `bg` / `fg` | 颜色 | — | 底色（压在图上的卡片用 `bg`）/ 字色 |
| `recolor` | boolean | 有 `fg` 时 `true` | 按 `fg` 改写正文色；嵌套组件不动 |
| `flush` | boolean | `true` | 把内部裸图片铺平 |
| `pad` / `radius` | css 简写 / css 长度 | — / `0` | 内边距 / 圆角 |

平台：叠压本身 ✅ Android（真机复现「`z-index` 对普通块无效、后写的在上面」）；`edge` ⚠️ 仅本地；
iOS ❌。

- `pull="auto"` 只抵掉**一个块间距**（无缝），要**真压进去**（卡片压图）给数字：`pull="40"`。
- 想压住上一块的**图片**：图片是替换元素，绘制阶段晚于后一块的背景 —— 组件靠一条 `transform: translateZ(0)`
  把它提升为层叠上下文才压得住。你自己写 HTML 做同样的叠压时，这条 `transform` 不能省。
- `z` 别乱加：普通块流里它不顶用，加的 `z` 只会让你误判「为什么还是被盖住」。

## `:::split` + `:::col` —— 左右拼贴

容器把直接子块排成一行，列用权重分宽度。**两个一起用**，`:::col` 不在 `:::split` 里就是普通块。

`:::split`

| 参数 | 取值 | 默认 | 说明 |
| --- | --- | --- | --- |
| `gap` | css 长度 | `0` | 列间距 |
| `align` | `stretch` / `center` / `start` / `end` | `stretch` | 纵向对齐 |
| `dir` | `row` / `column` | `row` | 并排 / 堆叠 |
| `wrap` | boolean | `false` | 是否换行 |
| `edge` | 同 `:::bleed` | `false` | 容器本身出血 |

`:::col`

| 参数 | 取值 | 默认 | 说明 |
| --- | --- | --- | --- |
| `span` | number | `1` | 宽度权重（6+4 = 60%/40%） |
| `pull` | number | — | 向左压进前一列多少像素 |
| `z` | number | — | 重叠时谁在上面（`col` 是 flex 子项，`z` 真的生效） |
| `pad` / `bg` / `fg` | css 简写 / 颜色 / 颜色 | — | 内边距 / 底色 / 字色 |
| `recolor` / `flush` | boolean | 有 `fg` 时 `true` / `true` | 改写正文色 / 铺平裸图片 |
| `radius` | css 长度 | — | 圆角 |
| `align` / `valign` | `left` / `center` / `right`；`center` / `end` | — | 文字水平 / 内容纵向对齐 |

平台：`split` / `col` ⚠️ **未上真机**（flex 权重与行内声明在草稿 API 逐条存活、本地几何对，读者端没有记录）；iOS ❌。

- **比例写在列上，不写在容器上**：`span="6"` + `span="4"`。用权重（`flex:6 1 0%`）而不是百分比宽度 ——
  百分比遇到 `gap` 会溢出，权重分配不会。
- 列里放图想「贴死列底」：用 `:::image{gap="0"}`。只给包层去外边距不够，主题内联到 `<img>` 上的
  下外边距会塌出去，参数等于没写。

## `:::hscroll` —— 一排图左右滑

纯 CSS，三层：滚动容器、超宽轨道、定宽子项。**必须写 `scroll` 才开**。

| 参数 | 取值 | 默认 | 说明 |
| --- | --- | --- | --- |
| `scroll` | boolean | `false` | 显式开启横向滑动（不写 / 只有一张图 / 正文没图 → 纵向图片流，不出滚动条） |
| `item` | number 20~100 | `78` | 每项占容器宽度的百分比 |
| `space` | css 长度 | `10px` | 项间距（用子项右内边距实现，不是 flex gap） |
| `gap` | css 长度 | 主题块间距 | 容器下外边距 |
| `radius` | css 长度 | 主题小圆角 | 图片圆角（不写在滚动容器上） |
| `hint` | text | `左右滑动查看` | 滑动提示；`hint=false` 关掉 |
| `hint-color` | 颜色 | 主题弱文本色 | 提示文案颜色（深色块里要传） |
| `edge` | 同 `:::bleed` | `false` | 左右出血 |
| `aspect` | 比例（`8/5`） | — | 画廊里每张图统一比例；不给就按原图 |

平台：`scroll` ✅ Android（v2 inline-block 结构真机滑得动）；`aspect` ⚠️ 仅本地；iOS ❌。

- 混比例图 + 定宽项 = 带子下沿出台阶（差几像素，肉眼就是脏）。要么给 `aspect` 统一裁切，要么别混。
- 轨道上那条 `max-width:N% !important` **不能删**：读者端给 section 压了 `max-width:100% !important`，
  超过 100% 的宽度会被夹回去，夹了就没有可滚的余地（v1 真机滑不动的头号死因）。
- 提示文案只能靠 `hint`：静态字，读者端没有别的信号告诉它这排能滑。
- 想折两层就写两个 `:::hscroll`，或用 `:::gallery`；`hscroll` 永远一行。

## `:::vtext` —— 竖排文字

`writing-mode: vertical-rl`：字从上往下、行从右往左。

| 参数 | 取值 | 默认 | 说明 |
| --- | --- | --- | --- |
| `size` | css 长度 | `28px` | 字号 |
| `height` | css 长度 | `220px` | 一列能排多长；写小了会换列 |
| `weight` | number | `700` | 字重 |
| `tracking` | css 长度 | `4px` | 字间距（竖排里是列距） |
| `tone` / `fg` | tone 名 / 颜色 | `primary` / — | 字色来源 / 直接指定字色（优先于 `tone`） |
| `bg` / `pad` / `radius` | 颜色 / css 简写 / css 长度 | — | 底色 / 内边距 / 圆角 |
| `align` | `left` / `center` / `right` | `left` | 块在父级里的水平位置 |
| `gap` | css 长度 | 主题块间距 | 下外边距 |
| `text` | text | 用正文 | 文字；只取纯文本，块级元素会把列拆散 |

平台：✅ Android 可用（真机竖排成立）；iOS ❌（差异未知）。

- **写中文**：英文/数字在 `vertical-rl` 下会被旋转 90°，不是竖排。中文默认直立，不需要 `text-orientation`
  （它不在白名单里，写了反而危险）。
- `height` 一定要给：它决定「一列多长」，不给就是默认 220px，长标题会掉到第二列。
- 正文不要写成多个段落；给 `text="…"` 最稳。

## `:::fold` —— 竖向折叠

固定高度 + 框内上滑 + 底边渐隐，用来把长名单按住。`<details>` 在微信端只剩 `<summary>`，所以折叠只能这么做。

| 参数 | 取值 | 默认 | 说明 |
| --- | --- | --- | --- |
| `height` | css 长度 | **不折叠** | 折叠高度；不给就正常流式展开，一条 `overflow` 都不输出 |
| `fade` | css 长度 | `56px` | 底边渐隐高度；`fade=false` 关掉（关了读者看不出还有内容） |
| `fade-color` | 颜色 | 白 / `bg` | 渐隐到的颜色，**必须等于周围底色** |
| `hint` | text | `向上滑动查看` | 提示文案；`hint=false` 关掉 |
| `hint-color` | 颜色 | 主题弱文本色 | 提示文案颜色（深色块里要传） |
| `bg` | 颜色 | — | 折叠块自己的底色（渐隐色跟着它走） |
| `gap` | css 长度 | 主题块间距 | 容器下外边距 |

平台：✅ Android（手指在框内能上滑到底、渐隐层没拦住触摸）；iOS ❌。

- 滚动容器上**不能加 `border-radius`**（内容会按圆角被裁掉）。要圆角就套一层 `:::bleed{radius="12px"}`，把圆角写在**不滚的外层**。
- 深色屏里用 `fold`：`bg` 与 `fade-color` 都得给成深色，否则底边渐成一条脏白。
- **别在 `fold` 里放 `hscroll{edge}`**：fold 的 `overflow-x:hidden` 会把出血量吃掉（本地量到左右各裁 50px，首图被切）。
  结构上能放（两层轴不同），但手势落点未验，宁可分开写。

## `:::hero` —— 图上叠字

背景图做底、文字按正常流压在上面（不用 `position`），自带压暗层。

| 参数 | 取值 | 默认 | 说明 |
| --- | --- | --- | --- |
| `image` | url | — | 背景图（发布时自动搬素材库；搬不到 = 读者端整块白） |
| `height` | css 长度 | — | **最小**高度（文字多了整块变高，不裁字） |
| `aspect` | 比例（`16/9`） | — | 用比例算高度；与 `height` 同时给时两个都生效 |
| `align` | `start` / `center` / `end` | `end` | 文字块的垂直位置（flex 对齐） |
| `scrim` | number 0~1 | `0.45` | 压暗强度；`0` 就不出压暗层 |
| `fg` | 颜色 | 有图=白 / 无图按底色取黑白 | 字色 |
| `tone` / `bg` | tone 名 / 颜色 | `dark` / — | 无图时的底色 / 显式底色（兼作图兜底） |
| `board` | boolean / `start` / `center` / `end` | `false` | 实底文字板：正文变成一条贴满块宽的不透明色带；`true` 位置跟 `align`，写 `start`/`center`/`end` 覆盖文字位置 |
| `board-bg` / `board-fg` | 颜色 | 块底色 / `fg` | 文字板底色 / 字色 |
| `board-pad` | css 简写 | 同 `pad` | 文字板内边距 |
| `bg-position` | css 关键字（`center` / `top` / `50% 20%`） | `center` | 背景图铺放位置（`aspect` 只能整体裁，取不到「只露上半幅」） |
| `pad` / `radius` | css 简写 / css 长度 | `28px 24px` / — | 内边距 / 圆角（给了才开裁切） |
| `edge` | 同 `:::bleed` | `false` | 左右出血 |
| `recolor` / `flush` / `gap` | boolean / boolean / css 长度 | `true` / `true` / 主题块间距 | 改写正文色 / 铺平裸图片 / 下外边距 |

平台：图上叠字 + 压暗层 ✅ Android；`board` 与 `bg-position` ⚠️ **未上真机**（只验了本地几何与属性存活）；iOS ❌。

- 压暗层是**多层背景的第一层**：`background-image: linear-gradient(…), url(…)`。写反（`url` 在前）等于把压暗层
  藏到图后面，图不透明时完全看不见。
- `align` 一次管两件事：文字位置 + 压暗方向（字坐哪端，哪端更暗）。`board` 只覆盖文字位置，不碰压暗方向。
- 封图自带标题字时，别叠大字：用 `board` 让正文变成一条不透明的色带（板贴满块宽靠 `align-self:stretch`，
  不是 `width:100%` —— 百分比按内容盒算，右侧会短一截）。
- `board` 的色带是不透明的，所以在板上**不需要压暗层**也能读清；`scrim` 只服务「直接压在图上的字」。
- `bg-position` 只收 CSS 关键字（字母数字 `%` `.` `,` `-` 与空白）。带引号或分号会被忽略并报诊断。

## `:::image` 的三个比例相关参数

海报的节奏由图片比例决定。这三个参数在 `:::image` 上，不是新版式原语。

| 参数 | 取值 | 默认 | 说明 |
| --- | --- | --- | --- |
| `aspect` | 比例（`9/16` / `16:9` / `1` / `0.75`） | 不给=按原图 | 按比例**裁切**，不压扁；`:` 与 `/` 都收 |
| `fit` | `cover` / `contain` | `cover` | 填满并裁切 / 完整显示留底色；没有 `aspect` 时无效果 |
| `gap` | css 长度 | 主题块间距 | 图下的外边距；拼贴列里想贴死就 `gap="0"`（会连 `<img>` 自己的下边距一起归零） |

平台：`aspect` ✅ Android（900×1100 的图被裁成 9:16、不是压扁）；`gap` ⚠️ 仅本地；iOS ❌。

---

## 陷阱清单（五条，每条都会静默翻车）

**① 出血块的宽度要 `max-width: … !important`。** 读者端有这一条：

```css
.rich_media_content *{max-width:100%!important;box-sizing:border-box!important;word-wrap:break-word!important}
```

`*` 意味着正文里**每一层**元素都被夹；带 `!important` 意味着行内不带 `!important` 的声明必输。
症状很具体：**左边贴死、右边一条白边**（不是整体缩、不是左右各缩）。成因是宽度被夹回 100% 后
`margin-left`/`width`/`margin-right` 三值过度约束，规范规定丢掉 `margin-right` 的指定值反算它。

- `:::bleed` / `:::screen` / `:::overlap{edge}` / `:::split{edge}` / `:::hscroll{edge}` / `:::hero{edge}`
  **已经自带** `max-width:200% !important`，不要自己再补一条，也不要覆盖它。
- 你自己用 `brand_save.components`（默认 lean）或 `save_component`（full 模式）做「宽于正文的块」时，必须自己写上 `max-width:…!important`。
- 看到单边白边**不要靠加 `edge` 去救**：那只会把右边留在原地、把左边裁更多。

**② `screen{pad}` 一身二职 → 内容缩进用 `text-pad`。**
`pad` 同时是「底色边界」和「内容从哪里开始」，于是「画廊铺满 + 标题不贴边」只能靠手算 `hscroll{edge}` 去抵消。
现在写 `pad="52px 0" text-pad="0 26px"`。代价：`text-pad` 按标签下发的，直接写进正文的嵌套组件（`:::card`）不吃
这条 padding，会贴着屏边 —— 要它有留白就把 `pad` 的横向给回去。

**③ `hero{board}` 用 `align-self:stretch`，不要 `width:100%`。**
百分比按**包含块的内容盒**算，而负外边距只挪位置、不改宽度：`width:100%` 得到「宽 = 容器宽 − 两侧 pad、
左边被推到 0」，右侧短一截。`align-self:stretch` 才贴满。用 `board` 参数就不用手写这两条，但别自己另造一套。

**④ `fold` 里嵌 `hscroll{edge}` 会被裁。**
`fold` 的滚动容器是 `overflow-x:hidden`，画廊的出血量被它吃掉（本地量到画廊根盒 `-22…397`、fold 视窗 `28…347`，
左右各 50px）。要出血就别把画廊放进 `fold`；`fold` 自己没有 `edge` 参数，同一个理由。

**⑤ 图的三种失败样子。** `<img>` 外链且 relocate 关掉 → **整条删除**（读回 `img` 0 张）；
`hero` 的背景图搬不上素材库或 URL 带引号 → **整条 `style` 被清空**（白板一块）；
`object-fit` 丢了 → 图被**拉变形**（人变胖变瘦）。三种在本地预览里都看不出来。

---

## 一屏一屏的写法

完整样板见 `examples/poster-layout.md`。下面每段只示范**一个**上面的坑，抄的时候连参数一起抄。

**1. 全幅图封面 + 文字板**（`board` 贴满、不用 `position`）

```
:::hero{image="https://example.com/cover.jpg" aspect="16/9" align="end" edge="screen" gap="0" scrim="0.3" board="true" board-bg="#17181a" board-fg="#f1efe8" board-pad="18px 22px"}
### 活动名写在文字板上
副标题也在这条板上
:::
```

**2. 整屏色块信息屏**（`fill` 撑一屏、`valign` 居中、`recolor` 自动换字色）

```
:::screen{variant="solid" tone="dark" edge="screen" gap="0" fill="screen" valign="center" align="center" eyebrow="CHAPTER 02" title="时间·地点·票档" title-size="34px" subtitle="一屏一件事，屏与屏直接接上"}
正文段落会被自动改成色块字色；`:::card` 这类嵌套组件保持自己的配色。
:::
```

**3. 出血屏：图铺满、字不贴边**（`pad` 管竖、`text-pad` 管横，不用手算 `edge`）

```
::::screen{tone="primary" edge="screen" gap="0" pad="52px 0" text-pad="0 26px"}
## 剧照
:::hscroll{scroll="true" item="64" space="10" aspect="8/5" hint="左右滑动查看"}
![一](https://example.com/1.jpg)
![二](https://example.com/2.jpg)
:::
::::
```

**4. 白底卡片压住图片下沿**（数字 `pull` 才是真压，`auto` 只消缝）

```
::::bleed{edge="screen" gap="0"}
![整幅图](https://example.com/full.jpg)
::::
:::overlap{pull="40" bg="#ffffff" pad="22px 26px" radius="12px"}
### 压进来 40px
:::
```

**5. 六四图文拼贴**（比例写列上；裸图会被铺平，换成 `:::image` 就要补 `gap="0"`）

```
::::split{gap="0" align="stretch"}
:::col{span="6"}
![](https://example.com/left.jpg)
:::
:::col{span="4" bg="#f1ebe2" pad="24px 20px" valign="center"}
### 六四开
`span` 是权重，不是百分比。
:::
::::
```

**6. 长名单折叠**（深色屏里 `bg` 与 `fade-color` 都要给）

```
:::fold{height="200px" fade="56" bg="#17181a" fade-color="#17181a" hint-color="#9a9a9a" hint="向上滑动看全名单"}
### 主创名单
- 导演｜某某
- 编剧｜某某
:::
```
