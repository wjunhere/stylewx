# stylewx 富组件参考

本文档说明 stylewx 的富组件语法、可用组件与微信端约束。
组件由 `@stylewx/components` 提供，`@stylewx/core` 在 Markdown 渲染阶段编译成**内联样式 HTML**。

---

## 1. 语法

```
:::组件名{参数="值" 参数2=值}
正文（完整 Markdown，可含嵌套组件）
:::
```

- 开启行：至少 3 个冒号 + 组件名 + 可选 `{参数}`。
- 闭合行：与开启行**冒号数量相同**的一行冒号。
- 嵌套：外层用更多冒号。

```
::::canvas{tone="paper" padding="18px 16px"}

:::card{title="卡片标题" icon="📌"}
卡片正文，支持 **加粗**、列表、图片。
:::

::::

```

- 参数值可用双引号或单引号包裹；不写等号时值为 `true`（如 `outline`）。
- 代码围栏（```` ``` ```` / `~~~`）内的 `:::` 不会被解析。
- 未闭合的组件会在文档结尾自动闭合（对 LLM 输出容错）。
- 只有 `callout` 系列支持 `:::warning 标题` 这种尾随标题写法；其它组件必须用 `title="…"`。

> 每个组件都必须闭合。漏写闭合 `:::` 会让后续内容被吞进该组件——此时渲染结果会带一条
> `diagnostics` 警告，`render_preview` 也会在返回里给出。

---

## 2. 微信端约束（实测结论）

以下结论来自对本项目绑定公众号的真实调用：`draft/add` 写入 → `draft/get` 取回 → Chromium 渲染核对。
复现脚本：`apps/mcp-server/scripts/probe-wechat-capabilities.mjs`、`packages/preview/probe-svg-full.mjs`。

| 特性 | 结果 | 说明 |
| --- | --- | --- |
| `<svg>` / `<animate>` / `<animateTransform>` | 保留并生效 | 自动循环、`begin="click"` 点击交互均可真实触发 |
| SVG 属性大小写 | 被小写化 | `viewBox` → `viewbox`；浏览器 HTML 解析器会按规范纠正回来，照常写驼峰即可 |
| `id` 属性 | **被剥离** | 因此 `url(#id)`（渐变 / 裁剪 / 遮罩 / `<use>`）全部失效，组件禁止使用 |
| SVG 内 `<a>` | 被移除 | SVG 里不能放链接 |
| `href="#…"` 页内锚点 | **直接报错** | `draft/add` 返回 errcode 45166，因此目录组件不含跳转链接 |
| `<script>` / `<style>` / `<iframe>` / `<details>` | 被剥离 | `<details>` 只剩 `<summary>`，所以点击展开只能用 SVG + SMIL |
| `position` / `filter` | 被过滤 | 组件不使用；布局一律用 `flex` + `gap` |
| `flex` / `gap` / `background-image`（渐变）/ `box-shadow` / `transform` / `transition` | 保留 | 灰度属性，校验器会给出 warning，但实测可用 |
| 负 `margin`（出血/叠压）/ `z-index` / `flex` 权重 / `min-height` / `overflow-x` / 超宽内层宽度 | 保留 | 逐属性实测（`probe-wechat-poster-css.mjs`）：兜值、百分比宽度、`flex:none` 均原样保留；`z-index` 对普通块需配 `transform:translateZ(0)` 才生效。见 [§35](./design/poster-layout.md) |
| 外链 `<img>`（且未上传素材库） | **被整条删除** | 同一内容只把图换成本地图上传，读回后 `img` 从 0 张变 4 张。正文图片必须走 `publish_draft` 的 relocate（本地/外链 → 素材库 → `mmbiz.qpic.cn`） |
| 读者端给 `section` 压的 `max-width:100%` | **会夹掉超过 100% 的宽度** | 真机证据：同结构文章必须写 `max-width:1000% !important` 才能横滑；本地 Chromium 与草稿 API 都看不出这条（§35.10）。宽于容器的块（画廊轨道、出血块）因此都要抬 `max-width` |
| `height:100vh` / `100dvh` / `100svh` / `aspect-ratio` | 保留 | 但「保留」不等于「正好一屏」：`vh` 指读者端的**布局视口** = 阅读区。**Android 已验：`fill` ≈ 屏幕高度的 80%（= 阅读区）**，`aspect-ratio` 也能生效；iOS 未验。详见 [§35.11](./design/poster-layout.md) |
| `transform: skew / rotate` | 保留 | **Android 已验生效且不被裁**（`:::screen{skew,rotate}`）；变换后四角会溢出原盒，不要用在贴边块上（§35.13） |
| `writing-mode` | 保留 | **Android 已验可用**（真机竖排成立），已做成 `:::vtext`；iOS 未验，差异未知（§35.13） |
| `<img>` / SVG `<image>` 外链 | 会被拦截 | `publish_draft` 会自动下载并上传到素材库，替换为 `mmbiz.qpic.cn` 链接（含 SVG `<image>`） |
| `overflow-y:auto` + 固定高度 | 保留 | 折叠块（`:::fold`）靠它上滑阅览；`overflow` 要成对给（`-x:hidden`），`pointer-events:none` 也保留（§35.16）。**Android 已验**：手指在框内能上滑、渐隐层没拦住触摸（单机单次；iOS 未验，§35.17） |
| `aspect-ratio` / `object-fit` | 保留 | 图片比例走 `<img>` + `aspect-ratio` + `object-fit`（`:::image{aspect}`）；section 上的 `aspect-ratio` 已在 Android 验过（§35.11、§35.16）；`:::image{aspect="9/16"}` 也 **Android 已验**：900×1100 被裁成 9:16、不是压扁（单机单次；iOS 未验，§35.17） |
| `background-image` + `url(…)` | **有条件保留** | URL **必须已经是微信图床地址**，且**不加引号**。带引号（含 `&#x22;`）或外链 → 微信把**整条 `style` 属性清空**（连 `background-size` / 字色 / 内边距一起没）。relocate 已覆盖背景图并在发布前硬断言（§35.16 ④） |
| `background-size` / `-position` / `-repeat` | 保留 | 多层背景（压暗渐变 + 图）也保留，第一层画在最上面；`:::hero` 的层序与压暗 **Android 已验**：白字看得清、压暗层正常显示（单机单次；iOS 未验，§35.17） |

因此本组件库的交互全部是**声明式 SVG + SMIL**，不含任何 JavaScript。

---

## 3. 组件清单

组件目录的单一事实来源是 `packages/components/src/catalog.ts`，
也可以直接调用 MCP 工具 `list_components`（支持 `category` 与 `format=markdown`）。

### 图片

| 组件 | 说明 |
| --- | --- |
| `:::image` | 单图 + 图注条，支持圆角、阴影、点击跳转；`aspect` / `fit` 可定图片比例（`9/16` / `4/3` / `1`），不给就按原图（见 [§35.16](./design/poster-layout.md) ②）；**Android 已验**：按比例裁切不压扁（单机单次，iOS 未验，§35.17）；`gap` 可去掉图下的外边距（拼贴列里贴死，以前写死成主题块间距） |
| `:::gallery` | 2~4 列多图网格 |
| `:::hscroll` | **版式原语**：横向画廊，一排图可左右滑（写 `scroll` 才开，否则退化为纵向图片流）；**Android 已验**真机滑得动（小米 HyperOS / 微信 Android 客户端，单机单次；iOS 未验）。`aspect` 让画廊里的图统一比例（定宽项 + 混比例图会在带子下沿留台阶）。见 [§35.6](./design/poster-layout.md) / [§35.19](./design/poster-layout.md) |
| `:::image-card` | 图文卡片（左图右文 / 上图下文） |
| `:::carousel` | 自动轮播（SVG + SMIL，无需点击） |
| `:::video` | 视频占位块：标出「此处该有视频」，真视频在编辑器里人工插入（微信正文禁 API 写视频） |
| `:::music` | 音乐占位块：**发布时自动插入**微信原生播放器（与视频相反，无需人工） |
| `:::search` | 推荐搜索占位块：**发布时自动插入**（`<mp-common-search>`），读者端可点击唤起搜一搜；放文末 |

### 结构

| 组件 | 说明 |
| --- | --- |
| `:::bleed` | **版式原语**：全幅块，内部图片铺满，可贴边出血（见 [§35](./design/poster-layout.md)） |
| `:::screen` | **版式原语**：全幅色块屏，一屏一构图，内部可嵌任意组件；`pad` 是容器内边距（底色边界）、`text-pad` 是内容内边距（只加在文字上，图片与嵌套组件不吃）—— 出血屏里靠它做到「图铺满、字不贴边」，见 [§35.19](./design/poster-layout.md) ⑤。给了显式 `bg` 时，行内 `code` 药丸的底色/字色/描边也跟着派生（`code-tone="keep"` 可退回主题配色；`pre` 代码块不跟），见 [§35.20](./design/poster-layout.md) |
| `:::overlap` | **版式原语**：纵向叠压，把本块向上收进、压住上一块；`edge` 让它与 `:::bleed` 一样横向出血（压在全幅图上的卡片不用再套一层 `screen`），见 [§35.19](./design/poster-layout.md) ②；显式 `bg` 时同样派生 `code` 药丸配色（`code-tone`，§35.20） |
| `:::split` | **版式原语**：拼贴容器，把直接子块排成一行 |
| `:::col` | **版式原语**：拼贴里的一列（`span` 定权重，`pull` 可压进前一列）；显式 `bg` 时同样派生 `code` 药丸配色（`code-tone`，见 [§35.20](./design/poster-layout.md)） |
| `:::vtext` | **版式原语**：竖排文字（`writing-mode: vertical-rl`，字从上往下、行从右往左），适合竖排标题；**Android 已验可用，iOS 未验**（见 [§35.13](./design/poster-layout.md)） |
| `:::fold` | **版式原语**：竖向折叠——固定高度 + 框内上滑 + 底边渐隐（长主创名单的常用手法）；不给 `height` 就退化成普通流式。见 [§35.16](./design/poster-layout.md) ①；**Android 已验**：框内手指能上滑（单机单次，iOS 未验，§35.17） |
| `:::hero` | **版式原语**：图上叠字——背景图做底、文字按正常流压在上面（带压暗层，不用 `position`）；没 `image` 就退化成纯色块屏。见 [§35.16](./design/poster-layout.md) ③；**Android 已验**：白字看得清、压暗层正常（单机单次，iOS 未验，§35.17）。`board` 把正文变成一条贴满块宽的实底文字板（封图自带标题字时不会再两层字打架），`bg-position` 调背景位置（只露图的上半幅）—— 两个新参数**未上真机**，见 [§35.19](./design/poster-layout.md) ① |
| `:::card` | 卡片容器，可设标题、图标、配色、变体 |
| `:::timeline` | 时间线，每行写 `时间 \| 内容` |
| `:::steps` | 步骤条，每行写 `标题 \| 说明`，纵向或横向 |
| `:::compare` | 两列表格 → 左右对比卡片 |
| `:::quote` | 引用：大引号 + 正文 + 落款（没有框也没有底，与 `:::card` / `:::callout` 的形状分开） |
| `:::toc` | 自动目录（按二三级标题生成，无跳转链接） |

### 装饰

| 组件 | 说明 |
| --- | --- |
| `:::divider` | 分割线：直线 / 圆点 / 波浪 / 渐变 / 带文字 |
| `:::section-title` | 章节标题：大号序号 + 渐变下划线 + 副标题 |
| `:::badge` | 标签 / 徽章，实心或描边 |
| `:::callout` | 提示框（别名 `:::info` / `:::tip` / `:::warning` / `:::danger` / `:::success` / `:::note`） |
| `:::background` | 局部背景块：柔和底色 / 渐变 / 实色 / 描边 |
| `:::canvas` | 整篇画布：给全文套一层纹理或渐变背景 |
| `:::draw` | 描边动画：下划线 / 波浪 / 对勾 / 圆圈 |

### 交互

| 组件 | 说明 |
| --- | --- |
| `:::reveal` | 点击展开（SVG + SMIL，单向；内容为纯文本自动折行） |
| `:::progress` | 进度条，进入文章后从 0 生长到指定百分比 |
| `:::pulse` | 呼吸圆点 + 文字，用于限时 / 重点提示 |

### 文章级

| 组件 | 说明 |
| --- | --- |
| `:::cover` | 封面头图：标题 + 副标题 + 作者日期，可配背景图 |
| `:::end-card` | 结尾卡片（别名 `:::follow`） |

参数与示例见 `list_components` 返回的 `components[].props` / `components[].example`。

---

## 4. 完整示例

见 `examples/component-showcase.md`。渲染产物：

```bash
# HTML + 390px 截图 + 校验报告
node --env-file=<工作区>/.env apps/mcp-server/scripts/render-showcase.mjs

# 真实发布到草稿箱并逐项核对微信侧存活
node --env-file=<工作区>/.env apps/mcp-server/scripts/verify-wechat-showcase.mjs
```

---

## 5. 给 AI Agent 的用法建议

1. 先调 `list_components` 拿到组件清单与参数，避免臆造组件名或参数。
2. **逐段推进**：写完一节用 `render_fragment` 验证（默认不回 HTML，省上下文），
   整篇定稿后再用 `render_preview` 做总检查。
3. 主题只改几处时用 `tweak_theme`（确定性、秒回），不要为了改一个颜色重新 `generate_theme`。
4. 定稿后用 `save_article` 落盘并拿到 `editorUrl`，交给人本地微调。
5. 组件正文里继续用 Markdown；需要强调层级时优先用组件（卡片 / 章节标题 / 分割线），
   而不是一味加粗。
6. 需要真交互（点击展开）才用 `reveal`；纯视觉动效用 `progress` / `pulse` / `draw`。
7. 图片直接用外链 URL，发布时会被自动搬运；不要自己拼 `mmbiz.qpic.cn` 链接。
8. 不要写 `href="#…"`、不要依赖 `id`、不要在 SVG 里用 `url(#…)`——这三件事微信端必然失效。
9. `render_preview` / `render_fragment` 返回的 `diagnostics` 若非空，说明组件写法有问题，按提示修正后再发布。

---

## 6. HTML 反向导入（编辑器「导入 HTML」）

渲染出的 HTML 带机器可读标记，因此可以**再导回编辑器继续编辑**，组件会还原成 `:::` 指令。

### 6.1 标记长什么样

```html
<div data-swx="card" data-swx-props="title=%E6%A0%87%E9%A2%98&amp;tone=primary">
  <div data-swx-body="1">…正文…</div>
</div>
```

- `data-swx`：组件名。
- `data-swx-props`：URL 编码的参数，导入时原样还原成 `{title="标题" tone=primary}`。
- `data-swx-body`：Markdown 正文容器，导入时按 DOM 结构还原成 Markdown。
- `data-swx-src`：结构化正文（时间线 / 步骤 / 表格对比 / 图库 / 轮播 / 点击展开 / 单图）的**原始文本**，导入时直接取用，避免 DOM 还原失真。

这些属性是 `data-*`，**实测微信 `draft/add → draft/get` 会完整保留**（含 SVG 元素），
所以从公众号取回的文章同样能导回。

### 6.2 还原规则

| 情况 | 结果 |
| --- | --- |
| 带 `data-swx` 的组件 | 还原为 `:::组件名{参数}`，嵌套时外层自动分配更多冒号 |
| 组件内 Markdown 正文 | 从 DOM 还原（标题 / 列表 / 表格 / 代码块 / 图片 / 加粗等） |
| 结构化正文组件 | 直接取 `data-swx-src` 原文 |
| 无标记的 HTML | 退化为普通 HTML→Markdown；无法映射的标签原样保留为 HTML |
| 标题 | 优先 `<h1>`，其次 `:::cover` 的 `title` |

### 6.3 用法

编辑器左侧「导入 HTML」→ 粘贴 HTML 或选择 `.html` 文件 → 「导入并还原」。
也可直接调接口：

```bash
curl -X POST http://localhost:3777/editor/api/import-html \
  -H 'content-type: application/json' \
  -d '{"html":"<section>…</section>"}'
# → { markdown, title, components: [{name, props, bodyFrom}], warnings }
```

代码侧：

```ts
import { htmlToMarkdown } from '@stylewx/components'
const { markdown, title, components, warnings } = htmlToMarkdown(html)
```

### 6.4 验证

```bash
# 本地往返：渲染 → 回导 → 再渲染，比对组件标记与纯文本
node --env-file=<工作区>/.env apps/mcp-server/scripts/verify-html-roundtrip.mjs

# 真实微信往返：发布 → 取回 → 回导，检查组件是否全部还原
node --env-file=<工作区>/.env apps/mcp-server/scripts/verify-wechat-showcase.mjs
```

`examples/component-showcase.md` 的实测结果：**21/21 组件标记一致、纯文本一致**；
从微信取回的 HTML 回导后 **16/16 组件类型全部还原**，标题与嵌套冒号均正确，0 条警告。

---

## 7. 自定义组件样式

组件样式分三层，**自由度只受微信白名单限制**，不受组件实现限制。

### 7.1 主题级覆盖（可复用，推荐）

主题里新增 `components` 段，按「组件名 → 部位 → 声明」三层寻址：

```json
{
  "components": {
    "card": {
      "root":  { "padding": "20px 24px", "border-left-width": "6px", "background-color": "#fffdf5" },
      "title": { "font-size": "19px", "letter-spacing": "1px" },
      "body":  { "line-height": "1.9" },
      "*":     { "font-family": "Georgia, serif" }
    },
    "badge": { "root": { "border-radius": "6px", "padding": "2px 12px" } }
  }
}
```

| 寻址键 | 命中范围 |
| --- | --- |
| `root` | 组件最外层元素 |
| `*` | 组件内所有元素（适合统一字体/颜色/行高这类可继承属性） |
| 语义部位 | 渲染器标记过的具体部位，如 `title` `body` `footer` `dot` `label`… |

**优先级**（后者覆盖前者）：`*` → `root` 或语义部位 → 实例级 `style`。

各组件支持哪些部位，由 `list_components` 返回的 `slots` 字段给出：

| 组件 | 可定制部位 |
| --- | --- |
| `card` | `root` `*` `title` `titleIcon` `body` `footer` |
| `callout` | `root` `*` `title` `body` |
| `quote` | `root` `*` `text` `author` |
| `section-title` | `root` `*` `index` `title` `underline` `subtitle` |
| `image` | `root` `*` `img` `caption` |
| `end-card` / `follow` | `root` `*` `title` `text` `footer` |
| 其余组件 | `root` `*` |

写了不存在的部位不会静默失效——`render_preview` / `render_fragment` 会返回诊断：
`主题里为 :::card 配置了「nosuch」部位，但该组件没有这个部位，覆盖未生效。`

### 7.2 实例级覆盖（一次性微调）

给单个实例加 `style` 参数，只作用于该组件最外层，优先级高于主题：

```
:::card{title="核心结论" style="border-left-width:5px;padding:18px 20px"}
正文
:::
```

### 7.3 通过 agent 下发

`tweak_theme` 支持 `components` 参数，确定性、秒回、不烧 LLM：

```json
{
  "theme": "tech-minimal",
  "components": { "card": { "root": { "padding": "20px" } } }
}
```

传 `null` 可清空某组件的覆盖：`{ "components": { "card": null } }`。

### 7.4 安全与约束

- 覆盖值会被**真实微信实测**的白名单校验：`position` / `filter` 等硬禁止属性直接报错。
- `data-swx-slot` 是渲染期的临时标记，应用覆盖后会被剥离，**不会出现在最终产物里**；
  没有配置任何覆盖时，组件输出与之前**逐字节一致**（有回归测试保证）。
- `*` 不会进入嵌套组件的子树——外层组件的 `*` 不会污染内层组件自己的样式。

---

## 8. 自定义组件（agent 自己定义新组件）

内置 35 个组件之外，agent 可以用 **HTML 模板定义全新组件**，存到本地组件库，之后用 `:::名字` 调用。
这让「组件库」本身变成可扩展的，而不是固定菜单。

### 8.1 定义

```
save_component{
  name: "brand-quote",
  description: "品牌引言卡：左侧色带 + 引号 + 可选作者",
  template: "<div data-swx-slot=\"card\" style=\"...\">{{title}}</div>",
  defaults: { ... },
  slots: ["card", "mark", "body"]
}
```

定义存到 `~/.stylewx/components.json`（可用 `STYLEWX_COMPONENTS_PATH` 覆盖）。

### 8.2 模板语法

| 写法 | 含义 |
| --- | --- |
| `{{prop}}` | 参数值，**默认 HTML 转义**；`{{prop\|raw}}` 不转义 |
| `{{body}}` | 正文（Markdown 已渲染成 HTML） |
| `{{theme.primary}}` | 主题配色，避免把颜色写死。可用键见下 |
| `{{#if prop}}…{{/if}}` | 条件块；`{{#unless prop}}…{{/unless}}` 取反 |
| `{{#each body}}…{{/each}}` | 按正文的非空行迭代；块内可用 `{{this}}`、`{{this.0}}`/`{{this.1}}`（按 `\|` 切分）、`{{@index}}` |
| `data-swx-slot="title"` | 声明可被主题样式覆盖的部位（渲染后剥离） |

可用主题键：`primary` `primarySoft` `primaryStrong` `onPrimary` `text` `muted` `weak`
`cardBg` `cardBorder` `divider` `canvasBg` `fontFamily` `fontSize` `lineHeight`
`blockGap` `radiusSm` `radius` `radiusLg`

参数名**不区分大小写**（存储时统一小写）。

### 8.3 例子

```
:::stat-list
2024 | 1200 万
2025 | 3800 万
:::
```

```html
<div data-swx-slot="list" style="margin:0 0 {{theme.blockGap}};background-color:{{theme.cardBg}};border-radius:{{theme.radius}};padding:12px 16px">
  {{#each body}}
  <div data-swx-slot="row" style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px dashed {{theme.divider}}">
    <span data-swx-slot="key" style="font-size:13px;color:{{theme.muted}}">{{this.0}}</span>
    <span data-swx-slot="value" style="font-size:14px;font-weight:600;color:{{theme.primary}}">{{this.1}}</span>
  </div>
  {{/each}}
</div>
```

### 8.4 保存时的安全闸门

`save_component` 会用一份「把所有参数都填上」的样例输入渲染模板并跑**微信校验**，
不通过直接拒绝并说明原因：

- `<script>` / `<style>` / `<iframe>` / `<input>` 等微信会过滤的标签
- `on*` 事件属性、`javascript:` 链接
- `position` / `filter` 等被过滤的 CSS 属性
- 与内置组件重名、组件名不合法（只允许小写字母/数字/连字符）
- 模板渲染结果为空、没有产出任何元素

### 8.5 两者的诊断

自定义组件有两类「静默失效」会在 `render_preview` / `render_fragment` 里被点出来：

| 情况 | 诊断 |
| --- | --- |
| 模板用了 `{{x}}` 但调用时没给 `x`（且不在 `#if` 里） | 「模板引用了未提供的参数「x」，该项渲染为空」 |
| 调用时给了 `x` 但模板完全没用到（多为参数名拼错） | 「收到了参数「x」，但模板里没有使用它（可能拼错了参数名）」 |

`#if prop` 里的参数视为可选，不会报第一类警告。

### 8.6 与其它能力的关系

- **样式覆盖**：自定义组件同样支持主题级 `components.<名字>.<部位>` 与实例级 `style`。
- **往返**：渲染产物带 `data-swx` 标记，`导入 HTML` 能还原成 `:::名字{…}`；
  正文按原文存在 `data-swx-src`，往返无损。
- **列表**：`list_components` 会合并本地自定义组件，并用 `origin: "user" | "builtin"` 区分。
- **删除**：`delete_component`，编辑器面板里也可以直接点 × 删除。
- **编辑器**：编辑器侧栏有「**组件库**」页——左侧列出全部组件（内置 + 自定义），
  右侧用**当前主题**渲染真实效果，可一键「插入到正文」或「复制示例」，并显示该组件的可定制部位。
  自定义组件也会出现在「富组件」面板的「我的组件」分组里，
  点一下即可插入（参数默认值会自动预填）；面板每次打开都从组件库实时读取，
  agent 新建的组件刷新即见。
