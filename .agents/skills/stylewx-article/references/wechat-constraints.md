# 微信端硬约束（实测）

以下结论来自真实公众号 `draft/add → draft/get → Chromium 渲染` 全链路实测，
不是社区传闻。复现脚本在仓库里：`apps/mcp-server/scripts/probe-wechat-capabilities.mjs`、
`probe-wechat-data-attrs.mjs`、`packages/preview/scripts/probe-wechat-svg.mjs`。

## 会被保留

| 特性 | 说明 |
| --- | --- |
| `<svg>` / `<animate>` / `<animateTransform>` | 完整保留，SMIL 动画真实播放 |
| `begin="click"` | 点击可真实触发（点击展开就靠它） |
| `flex` / `gap` | 布局可以用 |
| `background-image` 渐变、`box-shadow`、`transform`、`transition` | 灰度属性，草稿 API 保留（`background-image` 带 `url()` 时另有两条前提，见「图片」） |
| `data-*` 属性 | 完整保留（含 SVG 元素上），所以组件标记能往返 |
| `aria-label` / `role` | 保留 |
| `writing-mode` / `overflow-y:auto` / `aspect-ratio` / `object-fit` | 保留。竖排（`:::vtext`）、框内折叠（`:::fold`）、图片比例（`:::image{aspect="9/16"}`）都靠它们；**只有 Android 已验，iOS 未验**（见 `references/poster-layout.md`） |

## 会被剥离

| 特性 | 后果 |
| --- | --- |
| `id` | 所有 `id` 消失 → `url(#…)`、`<use>`、SVG 渐变/裁剪/遮罩全部失效 |
| `<svg>` 内的 `<a>` | 链接被移除 |
| `<details>` | 只剩 `<summary>`，折叠功能失效 |
| `position` / `filter` | 被过滤 → 不能绝对定位叠层 |

版面因此只能靠**负 margin + `transform` + flex 权重**摆。`z-index` 对普通块不生效（只对 flex 子项与定位元素生效），
要让后一块压住前一屏的**图片**，得用 `transform: translateZ(0)` 把它提升为层叠上下文（`:::overlap` 就这么做）。
逐属性实测见 `docs/design/poster-layout.md` §35.4。

## 会直接报错

| 写法 | 结果 |
| --- | --- |
| `href="#…"` 页内锚点 | `draft/add` 返回 **errcode 45166**，整条草稿发不出去 |

所以 `:::toc` 只做视觉编号，不带跳转链接。

## SVG 属性大小写

微信会把属性名小写化（`viewBox` → `viewbox`、`attributeName` → `attributename`），
但浏览器 HTML 解析器会按规范纠正回来，**照常写驼峰即可**，不用自己降级。

## 图片

- 外链图片（非 `mmbiz.qpic.cn`）**会被微信整条删除**：同一内容只把图换成本地图再上传，读回后
  `img` 从 0 张变 4 张。所以正文图片必须走「上传到素材库 → `mmbiz.qpic.cn`」这条路。
- `publish_draft` 默认 relocate，会搬 `<img src>`、SVG `<image href>` 以及 `background-image: url(…)`（`:::hero` 的底图）。
  **关掉 relocate 就要自己先把图搬好**：外链 `<img>` 被删除，背景图搬不上则微信把**整条 `style` 属性清空**（白板一块）。
- 写在 `style` 里的 `url()` **不能带引号、不能是外链**：带引号（含 `&#x22;` 这种数字实体）或外链地址，
  微信会把整条 `style` 清掉 —— 连 `background-size`、字色、内边距一起没。详见 `docs/design/poster-layout.md` §35.16 ④。
- 缺封面时 `publish_draft` 会自动生成一张主题色渐变封面。

## 校验器会拦的三类问题

| 规则 | 级别 | 原因 |
| --- | --- | --- |
| `no-hash-anchor` | error | `href="#…"` 导致 draft/add 失败 |
| `id-will-be-stripped` | warning | 依赖 id 的逻辑在读者端失效 |
| `svg-url-ref-broken` | error | `url(#…)` 引用在 id 被剥离后必然失效 |

`css-property-gray` / `css-property-unknown` 是 warning 级别，实测可用，可以保留。
