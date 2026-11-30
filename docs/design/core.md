# 内核与边界（§1–§8、§10）

包边界、微信白名单、测试策略、已知限制。上层：[设计说明索引](../DESIGN.md)。
编号与标题保持原样，`rg '^## 10\.' docs/` 可直达。

## 1. 为什么新增 `packages/service`

题目给定的结构为 `core/theme/validator/publisher/preview + apps/mcp-server/api`，
但明确要求 MCP 与 REST「复用同一套 service 层，不重复实现逻辑」。`analyze_article`、
`generate_theme`、`render_preview` 等是跨包编排逻辑，若在每个 app 里各写一份会重复。
为此新增一个轻量 `@stylewx/service` 包，只做编排，不含重型依赖：
MCP Server 与 REST API 都只调用它，实现真正的复用。

## 2. 同构边界

`core / theme / validator` 三个包**不 import 任何 DOM / Node 独有 API**：

- 不引入 `window`/`document`/`navigator`；不引入 `node:fs`/`node:path`/`process`。
- `core` 使用 `juice` 做 CSS 内联：juice 底层用 cheerio（服务端 HTML 解析，无需浏览器全局），
  且我们通过 `webResources: { links, images, scripts, svgs: false }` 完全关闭网络抓取，保持无头可复现。
- `validator`、`theme` 同样纯函数；微信图床域名白名单、CSS 白名单都在 `theme` 单一来源，`validator` 复用。

## 3. 微信 API 只在 publisher

所有微信网络调用（`token`、`material/add_material`、`draft/add`）只出现在 `@stylewx/publisher`。
`service` 通过依赖注入拿到 `WeChatClient`/`LlmClient`，`mcp-server`/`api` 在入口从环境构建它们。

## 4. 统一错误格式

MCP 与 REST 的错误统一为：

```json
{ "error": { "code": "…", "message": "…", "hint": "…" } }
```

- MCP 通过 `isError: true` + 文本 JSON 返回。
- REST 通过 `{ status, json: { error } }` 返回，状态码映射见 `apps/api/src/app.ts`。
- `hint` 是给 Agent 的下一步指引（如「请配置 WECHAT_APP_ID」）。

## 5. 测试策略：用注入 fetch 而非 nock/msw

`publisher` 的微信 API 测试采用**依赖注入的 mock fetch**（构造 `WeChatClient` 时传入自定义 `fetchImpl`），
而非 nock/msw。理由：全局 fetch 走 undici，nock 对 undici 的拦截兼容性不稳定；
注入 fetch 完全确定、零额外依赖，同样达成了「mock 微信 API、无真实网络」的目的。

## 6. 微信兼容白名单（三档，基于真实微信实测校准）

白名单常量在 `@stylewx/theme/src/css-whitelist.ts`。我们用**真实公众号**对 `draft/add → draft/get` 做了实测：
微信的「草稿 API」其实只过滤极少数内联样式属性，其余基本保留。据此把策略改为三档：

- **SAFE**（放行，无提示）：字体/文本、盒模型、纯色背景、边框/圆角、基础 display/列表等。
- **GRAY**（放行 + warning）：`float`、`transform`、`animation`、`transition`、`box-shadow`、`display:flex`、
  `flex-*`、`opacity`、`top/left/z-index`、`gap`、渐变 `background-image` 等 —— 微信**草稿 API 实测保留**、
  **Chromium 移动端实测可渲染**、**真实编辑器（ProseMirror）实测保留并渲染**；仅读者端最终显示需真机核对，
  故不硬禁止，只提示。
- **BANNED**（硬禁止 error）：`position`、`filter` 等**草稿 API 实测会过滤**的属性，以及结构层危险内容
  （`<style>`、`<script>`、`on*` 事件、`javascript:` 链接）。

> 三层实测证据（缺一不可，均用真实公众号 / 真实浏览器完成）：
>
> 1. **草稿 API**（`draft/add → draft/get`，这是我们发布草稿走的唯一路径）：
>    保留 `float/transform/animation/box-shadow/display:flex/opacity/top/z-index/gap/!important` 等；
>    **裁掉 `position`、`filter`**，以及 `<style>`、`<script>`、`on*` 事件、`javascript:` 链接。
> 2. **真实图文编辑器**（CDP 驱动专用 profile 的 Chrome，往 ProseMirror 正文粘贴含 `position:absolute`/`filter`/
>    `transform`/`box-shadow` 的 HTML）——**编辑器本身极宽容**：DOM 完整保留**全部**内联样式（含 `position`、`filter`），
>    且计算样式真实生效（`position=absolute`、`transform=matrix(...)`、`box-shadow=red 0 0 10px`、`opacity=0.5` 均读出）。
>    **即：真正的清洗发生在草稿 API 层，不在编辑器。**
> 3. **Chromium 移动端**（390px 视口 `getComputedStyle`）：gray 属性全部能渲染。
>
> 推论：对「无头排版 → 直接写草稿 API」的管线，`position/filter` 在 API 层即被裁，永远到不了读者端，
> 列为 BANNED 是**证据驱动、正确且安全**的。（编辑器虽会显示它们，但保存后仍会被草稿 API 裁掉。）
> 唯一未覆盖的是**读者移动端最终渲染**（需真机发布后才能核对），故 GRAY 仍以 `warning` 保留谨慎。

### 6.1 排版基线（不是白名单问题，是「合法但没法读」）

上面三档管的是**兼容性**（能不能在微信里活下来）。它管不了另一类错：
`line-height: 1.1` + `font-size: 11px` 完全合法、微信也完全支持，**但人读不了**。

`validator` 因此另有四条排版规则（常量在 `validate.ts` 的 `TYPOGRAPHY`）：

| rule | error 线（阻断发布） | warning 线 |
| --- | --- | --- |
| `typography-line-height` | < 1.3 | < 1.5 或 > 2.2 |
| `typography-font-size` | < 13px | < 14px 或 > 18px |
| `typography-block-spacing` | — | < 8px |
| `typography-letter-spacing` | — | > 0.15em |

判据取自 36 套预置主题的**实测区间**（lineHeight 1.55~2.06 中位 1.7；fontSize 14~17px），不是拍的数。

**分档原则：只有明显坏才 error。** 中间地带只警告 —— 硬拦「偏离预置区间」会把刻意的极简风一起误伤。
代价就是：1.4 行距的诗体排版能过去（带一条 warning），这是有意的。

实现上有几处必要的小心（都有测试守）：

- **只查正文 `<p>`**：h1/h2 用 1.2 的紧行高是对的，不能误报；
- **无文本的段落跳过**：判据是**渲染后的文本内容**，不是「有没有子元素」——
  `<p><img></p>`、`<p><img><span></span></p>`、`<p><br></p>`、`<p><!-- 注释 --></p>` 都不参与；
- **值从根节点继承**：主题在根节点给 `line-height: 1.1`、`p` 里不写，照样判得到；
- **单位都要换算**：`110%` / `16px` 行高要变成比值，`0.7em` 字号要乘父级字号；
- **每个 rule 最多报一次**：50 段的文章不该出 50 条一样的警告。

**为什么「无文本的段落」必须跳过（一次误报的根因）**：版式原语的 `flushImages()` 会给
「只包一张图的 `<p>`」清零行高 —— 这是既定做法，为的是去掉图片基线下方的缝
（`poster-layout.md §35.5 ②`）。那段里一个字都没有，行高对空盒子没有意义；
拿它去判「正文密排」是**判据错位**，会把一篇合法的海报稿判成 `pass=false`。
所以跳过依据必须是「渲染后有没有字」，而不是「是不是有子元素」：
`<p><img><span></span></p>` 有子元素但没有字，按子元素判就会漏。

> 反面代价：这条会放过「故意把有字的段落行高写成 0」的情况（`overflow:hidden` 之类）。
> 有意接受 —— 那类写法本来就会被 `css-property-banned` / `css-property-gray` 拦，
> 而排版基线的职责是「正文读不了」，不是「盒子没有字」。

它搭的是现成的车：`publish-via-browser.mjs` 本来就是「`validation.pass` 不过就中止」，
所以把规则加进 validator，弱模型写坏的排版在**发布那一刻**就被拦住，不需要新铺一条管线。

> 已知缺口：`publish_draft`（API 路径）**不跑校验**，直接拿 HTML 就发。
> 和 §20.7「给人看的稿子走浏览器通道」是同一类问题的另一面。

## 7. 测试覆盖

核心包（要求 ≥ 80%）实测：

| 包 | 覆盖率 |
| --- | --- |
| `@stylewx/core` | 100%（lines/statements） |
| `@stylewx/theme` | ~95% |

`@stylewx/validator` 实测约 85%。core / theme 的 vitest 已配置 `thresholds`（≥80%）强制约束。

## 8. 安全边界

- 只实现 `draft/add`（发布到草稿箱）；**未实现** `freepublish/submit` 群发。
- 所有凭据只从环境读取（`.env`），已在 `.gitignore` 排除，绝不提交。

## 10. 已知限制

- 主题内嵌代码不做逐 token 高亮（无 highlight.js / 网络依赖），由主题统一修饰 `pre/code`。
- `render_preview` 截图依赖本机安装 Chromium：
  `pnpm --filter @stylewx/preview exec playwright install chromium`。
  未安装时服务降级为返回 HTML + 校验报告（不崩溃，可正常发布），并提示安装。
- 微信草稿箱编辑器加载 `draft/add` 建的草稿时以简化视图显示（不完整渲染内联样式）；看点用「预览/发表」的读者端。

