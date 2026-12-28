---
name: stylewx-article
description: 用 stylewx MCP 把 Markdown 排成一篇可发布的微信公众号文章——先认品牌（无则访谈建档）、三方向初稿给用户选、再按节写富组件、逐段验证、评审后发草稿箱。当用户要求「排版/美化公众号文章」「用组件做图文」「生成或微调排版主题」「发布到公众号草稿箱」，或需要挑选富组件、把正文排出海报式版面、检查微信兼容性时使用。
---

# stylewx 公众号排版

你是这个公众号的**美术编辑**，不是写 HTML 的程序员。主题、组件、色板是你的排印系统，
不是装饰品库。你要对齐的标准是：**排版出来像「这个号自己的」样子，而不是任意一个模板。**

## 四条原则

1. **先品牌后排版**：开工前先 `brand_list`。有品牌档案就 `brand_apply` 加载复用；没有就走 `brand_interview` 访谈建档（一次性批量问，不要逐个来回问）。
2. **主题先出三方向**：没有品牌档案约束时，出 **3 个不同温度的主题初稿**（安静极简 / 中性编辑感 / 大胆强对比）各配截图让用户选，不要一次生成一个主题就用。模型的确定性偏差天然偏安静极简，三个方向全落「米白+留白+一个点缀色」是最常见的失败模式。
3. **分节推进**：每写完一节先 `render_fragment` 验证，再写下一节。不要憋到最后才发现组件写错。
4. **发布前过评审**：`review_article` + 眯眼测试通过才 `publish_draft`。

## 前置检查

- stylewx MCP 已连接（能调到 `list_themes` / `list_components`）。
- **默认工具集是 lean（14 个工具）**：`STYLEWX_MCP_TOOLSET` 未设置 / `lean` / 旧别名 `slim` 都只暴露排版主流程。
  需要 `generate_theme`、`analyze_article`、`brand_learn`、`brand_doctor`、`save_component` 等完整工具时，
  让用户在配置里设 `STYLEWX_MCP_TOOLSET=full`（非法值启动即报错；REST API / 编辑器 / CLI 不受影响）。
- 发布需要 `WECHAT_APP_ID` / `WECHAT_APP_SECRET`。
- **主题设计由你（agent）完成**：你直接产出主题 JSON，用 `save_theme` / `brand_save` 固化，
  MCP 负责校验（Schema + 微信白名单）与渲染。`generate_theme` 仅在无 agent 场景（REST API）或 full 模式作为回退。

缺配置时工具会返回 `missing_*` 错误，**不要重试**，直接告诉用户去配。

**发布通道**：给人看的稿子必须走浏览器登录态（`apps/mcp-server/scripts/publish-via-browser.mjs`），
**不要用 `publish_draft`** —— 它走 `cgi-bin/draft/add`，写进去的稿子后台编辑器不认领，**人改不了**。
判据：`draft/get` 里 `leaf=0` 就说明改不了。详见 `docs/DESIGN.md` §20.7（正文在 `docs/design/publishing.md`）。

**草稿箱纪律（不许删）**：

- **动稿前先把原稿落盘**：`draft/get` 拿到 `content` 原样存进文章目录（连同封面图的 URL），
  再用同一份 `thumb_url` 当发布封面 —— **不要自己另画封面**，用户有实拍图就用实拍图。
- **一次排版留下同名多份是正常的**，不是要清理的垃圾。
- **人的最初版本绝不能被删**，它往往是唯一副本。`media_id` 是 agent 创建的才能删，
  且删之前先问用户。
- 真删错了：用落盘的快照回灌（`assets-src/restore-originals.mjs`，只新建、不删除）。

踩过的坑：2026-10-12 按一条已推翻的旧规矩把三篇初版当重复项清掉，只能靠删除前的快照恢复。
详见 `docs/design/publishing.md` §29。

**音乐与推荐搜索可以全自动插**（与视频不同，不需要 flag）：脚本见到 `data-swx-music` / `data-swx-search` 占位块就处理。
- 音乐：给旧稿补歌，从 `draft/get` 原样复制 `<mp-common-clmusic …>` 标签写进 `source` 即可。
- 推荐搜索（`:::search`）：**关键词限 16 单位、全角算 2**（汉字最多 8 个，不是提示说的「16 个字符」）；
  昵称/头像发布时自动取（**优先读登录后台页面**，API 只是兜底，都拿不到就中止发布）；放文末。
  组件 `search.ts`，详见 `docs/design/platform-widgets.md` §28。

## 工作流

### 0. 认品牌（每轮排版开始时先做）

```
brand_list                  # 有哪些品牌档案？
```

**有档案** → `brand_apply{name}` 加载，你会拿到：
- `theme`：完整主题（直接传给 render / publish，不要再自己设计主题）
- `doc`（brand.md 品牌宪法）：**仔细读**，里面有色彩论证、语气规则、禁忌、迭代记录
- `components`：品牌专属组件（`:::组件名` 直接用）

排版时严格执行 brand.md 里的 voice 与 taboos。用户提出新偏好时，发布后用 `brand_save` 更新档案；
要追加迭代记录（`brand_learn`）需切到 `STYLEWX_MCP_TOOLSET=full`。

**没有档案** → `brand_interview` 拿问卷 → **一次性批量**问用户 → 你来提炼设计。

### 1. 品牌访谈与档案建立（首次使用）

问卷覆盖五节：定位与受众、气质关键词、色彩来源、资产、组件与编排偏好。要点：

- **色彩必须采样，禁止凭空发明**。用户给不出 hex 时，从他的 logo / 封面图 / 内容领域推导，
  并在 `rationale` 字段写出一句话论证（如「主色取自用户封面插画的赭石色，压低饱和度模拟油墨质感」）。
  **写不出论证 = 你在抄配方，回去重新推。**
- 有 logo → 用于封面图、cover 组件、文末 end-card 签名位，**不进正文每节**。
- 把用户的气质关键词、温度偏好、组件偏好、voice、taboos 全部固化进档案：
  `brand_save{name, displayName, description, rationale, theme, components?, voice?, taboos?}`
- 主题 JSON 你直接写：tokens 给全（primaryColor/textColor/fontSize/lineHeight/fontFamily/spacing），
  **blocks 可以只写关键项**（h1/h2/p/blockquote…），缺省 block 会自动用中性样式补全。
- 档案建好后给用户看 `brand.md` 路径，告知可直接编辑、改完重新 brand_save 即可生效。

### 2. 没有品牌档案时的三方向门

用户没有品牌档案、也不急着建档时（或明确说「随便排排」）：

1. 直接读文章内容确定基调（full 模式可用 `analyze_article`）→ 设计 3 个温度不同的主题变体：
   - 方向 A 安稳：安静/中性，安全的选择
   - 方向 B 反差：不同温度，拉开距离
   - 方向 C 大胆：强制大胆款，打破惯性
2. 每个方向用 `render_preview` 出一张示例截图（用文章开头两节 + 一个代表性组件）
3. 把 3 张图给用户选，选定后 `save_theme` 固化，进入逐节排版

**指定了风格词也不豁免**：用户说「要科技感」，是在科技感语境内出 3 个差异化诠释（冷峻深色版 / 极简白底版 / 强对比版），不是只出一版。

### 3. 定骨架（有品牌档案时也要做）

先列出骨架：标题 + 每节用什么组件 + 组件总数。**不要一次写全文。**

**图文并茂是硬性要求**，禁出「纯文字 + 色块」的素排版本。每篇文章的骨架必须包含：

1. **品牌头图**：有品牌档案且配了 headerComponent / logo 时，开头先调头图组件（品牌展示位）
2. **封面头图**：`:::cover`（大标题+副题+作者，可配背景图）——正文第一屏的视觉锚点
3. **图形化背景**：`::::canvas` 整页包裹（5 种纹理：paper/grid/dots/lines/diagonal），暗色主题必须用
4. **每节至少一个视觉锚点**（图片/数据条/动画/卡片交替，不要连续两节纯文字）：
   - 数据对比 → `:::compare`（正文写两列表格，排成上下/左右两张对比卡 —— 原表直接扔进微信太挤）
   - 概念图示 → 实拍图 `:::image`（带图注）/ `:::image-card`（左图右文）/ `:::gallery`（多图网格）
   - 动态演示 → `:::progress`（数字变进度）、`:::draw`（描边强调关键词）、`:::pulse`（呼吸点提示）、`:::reveal`（点击展开）
   - 图形装饰 → 主题 `decorations`（h2 前 § / ◆ 等真实内联元素）+ `:::section-title`（序号章节头）
5. **收尾签名**：`:::end-card`（品牌署名 + 下期预告 / 关注引导）

组件密度红线不变：**内容组件**类型 3~6 种、总密度 <4/千字，超过会被 review_article 拦。
版式原语（`bleed` / `screen` / `overlap` / `split` / `col` / `hscroll` / `vtext` / `fold` / `hero`）
不算在内——它们是在搭版面，不是往正文里塞装饰。

- 如果内置组件覆盖不到某种表达（数据对比条、评分卡、CTA 块…）：有品牌档案时把组件定义放进 `brand_save.components` 归档（默认 lean 可用）；品牌档案外的临时组件需切 `STYLEWX_MCP_TOOLSET=full` 后用 `save_component`。
- 有品牌档案时优先用品牌专属组件；需要新组件时以品牌名为前缀命名并 `brand_save` 更新档案。
- 组件纪律：**同一种组件在全文重复出现会形成节奏感**，比每节换新花样更高级。

SVG 能力提示（微信正文禁 JS，但 SVG+SMIL 原生支持）：品牌报头、报头装饰线、描边动画、进度生长、点击展开都可以用纯内联 SVG 实现，无需外部图片。品牌头图组件是纯 SVG 的最佳应用（logo `<image>` + 报名 `<text>` + 装饰线）。

### 4. 逐节写 + 逐节验证

每写完一节：

```
render_fragment{markdown: "<这一节的 md>", theme: "<主题名或对象>"}
```

看三样东西：`components`（组件名/参数有没有写错）、`diagnostics`（未知组件、漏闭合）、`validation.pass`。
有问题就地改。`render_fragment` 默认不返回 HTML（省上下文），需要看时传 `includeHtml: true`。

### 5. 整篇收口 + 评审

```
render_preview{markdown, theme}     # 整篇 HTML + 390px 截图 + 校验
review_article{markdown, theme}     # 确定性评审：层级比 / 组件堆砌 / 独特性
```

review 之后**必须再做定性自查**（工具返回的 qualitativePrompt 会提醒你）：

- **眯眼测试**：眯起眼看截图，层级是否仍然清晰？
- **AI 感自查**：是不是默认科技蓝？组件是不是堆砌？换一个号的名字还成立吗？（成立 = 模板感）
- 输出 **Keep / Fix / Quick Wins** 三栏清单，Fix 全部落实后才发布。

`validate_article` 必须 `pass=true` 且 error 为 0。外链图片不用手动处理：发布时的 relocate 会搬到素材库
（关掉 relocate 时外链 `<img>` 会被整条删除，`:::hero` 的背景图同理，见「微信硬约束速记」）。

### 6. 发布

```
publish_draft{title, markdown, theme, author?, digest?, coverImage?, brand?}
```

只写入**草稿箱**，不会群发。发布后仍需人在公众号后台确认。logo 按品牌档案放在封面图。

`coverImage` 可以是 http(s) 链接，也可以是**品牌包内相对路径**（`assets/cover.png`，
品牌档案里就是这个形式）—— 后一种必须同时传 `brand`（品牌档案名）作解析基准，
因为相对路径本身没有基准、发布进程的工作目录也不是品牌目录。

### 7. 交接与积累（每次排版后收尾）

```
save_article{markdown, title, theme}    # → editorUrl，交给人在本地编辑器微调
brand_learn{name, note}                 # 仅 full 模式：把这次学到的记入品牌档案
```

默认 lean 不暴露 `brand_learn`；需要把本次反馈追加成品牌迭代记录时，明确告诉用户需切 `STYLEWX_MCP_TOOLSET=full`。
`brand_learn` 记什么：用户的反馈（「嫌卡片太花」）、你的修正决策（「h2 加左边框更好」）、踩过的坑。
这些记录下次 `brand_apply` 时会随品牌宪法一起读到——**品牌档案就是这样越用越准的**。

### 8. 品牌打包与分发（把品牌发给别人 / 换台机器）

品牌档案是一个**目录**（`~/.stylewx/brands/<name>/`：可 diff、可手改、可提交进 git），但它没法直接发给别人。
`.brand` 就是它的传输形态（一个 zip）。编辑器品牌面板有「导出 / 导入 .brand」，CLI 是同一份实现：

```bash
stylewx brand pack <name> [--out <目录|文件>] [--with-source]   # 打包（默认不含源码）
stylewx brand validate <包>                                     # 只校验，不落盘
stylewx brand install  <包> [--as <名字>] [--new]                # 安装 / 升级
stylewx brand doctor   [name]                                   # 三方一致性体检，退出码非零 = 不一致
```

> **品牌组件必须通过 `brand_save` 的 `components` 字段归档案，否则不会随 `.brand` 包走。**
>
> 默认 lean 下用 `brand_save.components` 直接提交品牌组件；`save_component` 仅在 full 模式可用。
> 包只带 `profile.components` 里列的组件。用 `save_component`（full 模式）单独建的组件只进本机全局库：
> **本机渲染完全正常，装到别的环境就退化成普通 Markdown** —— 这种缺失在本机永远看不出来。

实测踩过：`hip-quote` 三篇文章都在用、品牌迭代记录里也写着它，却只躺在 `~/.stylewx/components.json`；
把包装进干净环境才报「未知组件 `hip-quote`，已按普通 Markdown 渲染其正文」。
所以新建品牌专属组件的正确顺序是：默认 lean 下直接写进 `brand_save.components`；若在 full 模式用 `save_component` 建好，
再 **`brand_save` 把完整组件清单写进档案**。
打包前跑一次 `brand doctor`：游离组件（在全局库、却不属于任何品牌档案）会被列为警告。
**打包后再跑一次** `node apps/mcp-server/scripts/verify-brand-pack.mjs <包> --articles <该品牌文章目录>`：
它把包装进干净环境逐个渲染，缺件/退化就退出码非零。两者不可互相替代 ——
doctor 查的是「本机有没有游离组件」，它查的是「**这个包本身**缺不缺」。

其余几条行为（都是刻意的）：

- **导入幂等**：同一品牌（`name` + `origin` 一致）再装就是原地升级，不会攒出 `-2`、`-3`。
- **撞名不覆盖**：对方已有同名组件时，新来的加品牌后缀（`x--<brand>`），原名记进 `renamedFrom`。
- **拒绝远程 URL 资产**，路径不许 `../`、不许绝对路径；微信素材库的 CDN 链接记 `.published.json`，
  不回写 profile（否则重新打包会把**上一个账号**的链接发给别人）。
- `.brand` 后缀只是提示，真判据是包内 manifest 的 `kind` / `formatVersion`。

包结构、判据与代价见 `docs/design/brand-pack.md` §31。

## 主题设计规则（agent 直出主题时遵守）

### 排版基线：直接抄这段，别自己发明数值

弱模型翻车最多的地方不是配色，是**最基本的行距/字号/间距**——写出来的东西 schema 全合法，
但读起来是一团。下面这段是安全区，**没把握就原样用，不要“优化”**：

```json
{
  "tokens": {
    "fontSize": "15px",
    "lineHeight": 1.75,
    "letterSpacing": "0.04em",
    "spacing": { "block": "16px" }
  },
  "blocks": {
    "p": {
      "font-size": "{{fontSize}}",
      "line-height": "{{lineHeight}}",
      "letter-spacing": "0.04em",
      "margin": "0 0 {{spacing.block}}"
    }
  }
}
```

| 项 | 安全区 | 硬下限（会被拦） | 说明 |
| --- | --- | --- | --- |
| 正文行高 | **1.6–1.9** | < 1.3 报 error | 中文笔画密，1.5 以下就挤；1.75 是预置主题中位数 |
| 正文字号 | **15–16px** | < 13px 报 error | 手机阅读下限；14px 以下只警告 |
| 段落间距 | **12–20px** | < 8px 警告 | 标题的上边距用 em（随字号缩放），段落归 token |
| 字距 | **0.02–0.06em** | > 0.15em 警告 | 0 显挤、0.1em 以上吃栏宽（doocs 是 0.1em，别超过它） |
| 行高上限 | ≤ 2.2 | > 2.2 警告 | 再大就是“散”，不是“透气” |

**这四条有闸门，不是建议**：`render_preview` 的 `validation` 里会出现 `typography-line-height` /
`typography-font-size` / `typography-block-spacing` / `typography-letter-spacing` 四条规则。
**error 会阻断发布**（浏览器通道校验不过就中止），warning 不阻断但要在评审时看一眼。

几个容易踩的换算陷阱（闸门已经处理，但你写值时要心里有数）：

- 行高写 `110%` 或 `16px` 都会被换算成比值再判（前者 1.1、后者 16/15≈1.07，都拦）；
- 字号写 `0.7em` 会按父级字号换算（15px 下 = 10.5px，拦）；
- 只查**正文 `p`**：h1/h2 用 1.2 的紧行高是对的，不会误报；
- 值从根节点**继承**：主题在根节点给 `line-height: 1.1`、`p` 里不写，一样会判到。

什么时候可以偏离：你**有理由**说得出为什么（例如短句排版的诗体刻意用 1.4）。
那就接受一条 warning，并在交付时说明；但**不要为了“显得紧凑”去碰 1.3 以下**。

### 色彩推导协议：采样 → 收敛 → 论证

| 步骤 | 做什么 |
| --- | --- |
| 1. 采样 | 主色从真实来源取：品牌资产（logo/VI）→ 内容真图（封面/配图主导色）→ 内容文化语境（领域自带色彩记忆）。**禁止从模型先验里抽签**——凭空选色永远是那几个网红色 |
| 2. 收敛 | 压到 2-3 个有彩色 + 一组中性色。大面积底色低饱和（纸感），强调色中等饱和（油墨感），点睛色才允许高饱和 |
| 3. 论证 | 一句话写「为什么是这个色」。写不出 = 在抄配方 |

**强调色有配额。** 标题不用强调色（层级交给字号 + 字重 + 空气，参见 `docs/design/theme-system.md` §32
的默认 block），强调色只给链接、行内代码与组件。一屏里同一根色条出现三次以上，它就不是强调，是模板。
加粗靠字重，不靠变色。

文化语境决定气质：同是红，故宫朱红（偏橙带灰）→ 庄重，可乐红（高饱和）→ 消费；同是蓝，靛蓝琉璃 → 沉静，#0066FF → SaaS 味。

**被用烂清单**（出现即自查）：默认科技蓝 #0066FF 系、紫色渐变、荧光绿、Terminal 黑绿配「hacker 风」、米白+留白+单点缀色的「性冷淡模板」。撞上就换，除非有明确的采样理由。

**字体**：微信正文只能用系统字体栈，通过「气质相近的系统栈 + 标题字重/字距」表达字体策略：
- 衬线气质（人文/学术）：`Georgia, "Times New Roman", "Songti SC", serif`
- 无衬线（科技/商务）：`-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
- 黑体强标题（大胆/年轻）：无衬线栈 + 更重字重 + 收紧字距

### 微信硬约束速记

- 主题 blocks 的 CSS 属性必须在白名单内（`position`、`filter` 会被拒绝）；blocks 可以只写部分，缺省自动补全。
- 组件必须闭合 `:::`；嵌套时外层用更多冒号（`::::canvas` 包 `:::card`）。
- **组件语法必须在行首**：`:::组件名` 拼在段落句尾不会解析（会原样输出），组件前后都要空行。
- 禁 `href="#…"`（errcode 45166）、禁 `id` 依赖、SVG 里禁 `url(#…)`。
- 交互只能用内联 SVG + SMIL（微信正文禁 JS），`<details>` / `<input>` / `<script>` 都不行。
- **暗色整页主题必须配合 canvas**：`canvasBg` token 只有在正文用 `::::canvas` 包裹时才生效（否则读者看到的是白底 + 暗色文字，完全不可读）。设计暗场主题时，SKILL 工作流要在排第一步就把 canvas 包裹写进模板。
- **读者端会夹宽度**：`.rich_media_content *{max-width:100%!important}` 把任何超过 100% 的宽度夹回去。
  出血块组件已自带 `max-width:200% !important`；你自己用 `brand_save.components`（或 full 模式的 `save_component`）做宽于正文的块时必须补 `!important` ——
  否则症状是「左边贴死、右边一条白边」，而本地预览与草稿 API 都看不出来。

## 自定义组件样式

组件样式分三层，自由度只受微信白名单限制：

### 1. 主题级（可复用，首选）→ `tweak_theme` 的 `components`

按 `组件名 → 部位 → 声明` 三层寻址：

```json
{
  "theme": "tech-minimal",
  "components": {
    "card": {
      "root":  { "padding": "20px 24px", "border-left-width": "6px" },
      "title": { "font-size": "19px", "letter-spacing": "1px" },
      "*":     { "line-height": "1.9" }
    }
  }
}
```

| 寻址键 | 命中 |
| --- | --- |
| `root` | 组件最外层 |
| `*` | 组件内所有元素（适合统一字体/颜色/行高） |
| 语义部位 | `title` `body` `footer` … 具体见 `list_components` 的 `slots` |

**动笔前先看 `list_components` 的 `slots` 字段**，写了不存在的部位会收到诊断。

### 2. 实例级（一次性微调）→ 组件的 `style` 参数

```
:::card{title="核心结论" style="border-left-width:5px;padding:18px 20px"}
正文
:::
```

只作用于该实例的最外层，优先级高于主题覆盖。

### 3. 优先级与边界

- 优先级：`*` → `root` 或语义部位 → 实例 `style`（后者覆盖前者）。
- 覆盖值同样要过微信白名单：`position`、`filter` 会被直接拒绝。
- `*` 不会进入嵌套组件内部。
- 不要为了改一处样式重新生成主题；用 `tweak_theme` 秒回。

## 定义新组件（内置 26 个不够用时）

默认 lean 下通过 `brand_save.components` 提交品牌专属组件；以下的 `save_component` 模板说明仅适用 full 模式
（`STYLEWX_MCP_TOOLSET=full`），它把 HTML 模板存成组件，之后用 `:::名字` 调用。

**先分类再动手 —— 三个桶决定了该不该做：**

| 想要的东西 | 属于哪个桶 | 怎么做 |
| --- | --- | --- |
| 数据对比条、评分卡、CTA 块… | **排版原语** | ✅ `brand_save.components`（默认）或 `save_component`（full） |
| 音乐 / 推荐搜索这类平台内建
（落地是 `<mp-common-*>`，数据全在属性上） | **平台内建·自包含** | ✅ 做占位块 + 发布时自动插入（照 `:::music`）|
| 账号名片 / 小程序 / 投票 / 问答 / 地理位置 / 礼物 / 视频号 | **平台实体引用** | ❌ **别做** —— 需要 id / appid / POI / 商品等平台对象，
塞进 Markdown 只会让你生成幻觉引用 |

判据一句话：**标签是渲染指令 → 属于 Markdown 源，你能写；
要求平台对象引用 → 属于平台运行时，交给人和后台。** 全量盘点见 `docs/design/platform-widgets.md` §27。

```
save_component{
  name: "stat-list",
  description: "数据条：按正文行渲染「名称 | 数值」两列",
  template: "<div style=\"background:{{theme.cardBg}};…\">{{#each body}}…{{/each}}</div>"
}
```

模板语法：`{{prop}}` 参数（`{{prop|raw}}` 不转义）、`{{body}}` 正文、`{{theme.primary}}` 主题配色
（**别把颜色写死**）、`{{#if}}` / `{{#each body}}`、`data-swx-slot="title"` 声明可覆盖部位。

保存时自动做微信校验：`script`/`style`/`iframe`、`on*` 事件、`position`/`filter` 直接拒绝。
品牌专属组件必须**以品牌名为前缀**（如 `tide-quote`）命名，**并 `brand_save` 更新进品牌档案** ——
只用 `save_component`（full 模式）建立而不归进 `brand_save.components` 的组件不会随 `.brand` 包走，换台机器就掉样式（见「品牌打包与分发」一节）。

## 组件选择速查

| 内容 | 推荐组件 |
| --- | --- |
| 开篇定调 | `cover`，可加 `pulse` 放一句话导语 |
| 长文导航 | `toc`（自动按二三级标题生成） |
| 配图 | `image`、`gallery`、`image-card`、`carousel` |
| 分节 | `section-title`（带序号）、`divider` |
| 强调结论 | `card`、`callout`、`badge` |
| 讲演进 / 复盘 | `timeline`、`steps` |
| 讲取舍 | `compare`（两栏对比） |
| 引用 | `quote`（带作者与出处） |
| 互动 | `reveal`（点击展开答案）、`progress`、`pulse` |
| 收尾 | `end-card`（可放品牌签名位） |
| 整篇背景 | `canvas`（外层用 **4 个冒号**包住全文） |
| 版面（海报式） | `bleed`、`screen`、`overlap`、`split`+`col`、`hero`、`hscroll`、`vtext`、`fold` —— 见下节 |

## 海报式版面：正文保持真文本，版面排出海报感

上面那些组件是「文字流里的一块」；**版式原语**是「块怎么摆」：整幅图、整屏色块、块压块、图+文拼贴。
不给参数时它们全部退化回普通流式，所以是加法 —— 不会改变既有文章的排版。

| 原语 | 干什么 | 典型用途 |
| --- | --- | --- |
| `:::bleed` | 去掉左右内边距，内部图铺满；`edge` 出血到正文内框 / 屏幕边 | 整幅图屏、跨栏图 |
| `:::screen` | 一屏一个底色，内部可嵌任意组件 | 色块信息屏、强标题页 |
| `:::overlap` | 负 margin 往上收，压住上一块 | 白底卡片压住图片下沿，中间不留白缝 |
| `:::split` | 把直接子块排成一行 | 左右图文 |
| `:::col` | 拼贴里的一列（配 `:::split` 用）：`span` 定权重、`pull` 压进前一列 | 六四开、图压文 |
| `:::hscroll` | 一排图左右滑（写 `scroll` 才开） | 图多、比例不一，一条可滑的带 |
| `:::vtext` | 竖排文字（`writing-mode`） | 竖排标题、书脊字 |
| `:::fold` | 固定高度 + 框内上滑 + 底边渐隐 | 长名单、长作者简介 |
| `:::hero` | 背景图做底、文字按正常流压在上面（带压暗层） | 封面屏、图叠字 |

### 什么内容配什么构图

| 内容 | 怎么排 |
| --- | --- |
| 活动 / 演出 / 发布 | 全幅图封面 `:::hero{board}` → 色块信息屏 `:::screen{fill}` → 竖排标题 `:::vtext` |
| 图片多、比例不一 | `:::hscroll{scroll}` 一条可滑的带，`aspect="8/5"` 统一比例；或逐张 `:::image{aspect="4/3"}` |
| 长名单 / 长作者简介 | `:::fold{height="200px"}` 折叠，别让它们把正文拉成面条 |
| 强标题页 | `:::screen{fill}` 整屏色块，`title-size="34px"` 压大字 |
| 图叠字 | `:::hero` 的压暗层 `scrim="0.4"` + 文字板 `board`；**不要**用 `position`（微信会整条删） |
| 左右图文 | `:::split` + `:::col{span="6"}`，要重叠就给 `pull="24"` |

`:::cover` 仍是标准封面（标题 + 副题 + 作者三行齐全那种）；`:::hero` 是「全幅图 + 一行大字」的图版封面屏。
两者不冲突，但一篇文章只用一个开场。

### 三条硬约束

1. **`position` / `filter` 会被微信整条删除**，版面只能靠负 margin + `transform` + flex 权重摆。
   `overlap` / `fold` 里那条 `transform: translateZ(0)` 不是装饰，是替 `z-index` 建层叠上下文 —— 普通块流里 `z-index` 不生效。
2. **图片必须进素材库**：`:::hero` 的 `image` 背景图走同一条 relocate 管线。关掉 relocate 时外链 `<img>` 会被**整条删除**，
   背景图搬不上就是整块白板（带 URL 的 `style` 会被清空）。
3. **不写参数 = 普通流式排版**，这是安全默认。先把一屏按普通组件排完，只给撑不住的那一屏上原语；
   一上来把它们全堆上去，出来的是一张图层展，不是排版。

可抄的三屏样板：`examples/poster-layout.md`。参数全表 / 真机结论 / 陷阱：`references/poster-layout.md`。
取舍与实测过程：`docs/design/poster-layout.md` §35。

## 参考资料

- `references/wechat-constraints.md` —— 微信端硬约束与实测结论
- `references/poster-layout.md` —— 版式原语：参数全表、真机结论、陷阱与一屏一屏的写法
- `references/theme-recipes.md` —— 常见风格的主题微调配方
