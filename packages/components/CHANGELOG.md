# @stylewx/components

## 0.9.0

### Patch Changes

- ae54e7c: 内置组件改为声明式注册：每个组件在实现文件里只写一份 `defineComponent` 定义（渲染器、目录元数据、参数表、别名、样式槽位、正文往返与尾随标题解析策略），`registry.ts` 统一校验并派生 `COMPONENT_DEFINITIONS` / 既有导出。目录、别名、解析、渲染与槽位不再各维护一份名单；`COMPONENT_SLOTS` 同时为全部旧语法别名补齐了规范组件的槽位。既有公开 API、别名、自定义参数与目录示例渲染结果保持不变（新增真实生产入口 `renderMarkdownToHtml` 对 6dce419 的 35 个目录示例与 8 个旧别名渲染基线逐字比对，别名替换命中另有断言）。
- Updated dependencies [beb13fb]
  - @stylewx/theme@0.9.0

## 0.8.4

### Patch Changes

- 833f0a7: 编辑器「富组件」面板改成从 catalog 生成：加组件不再需要改 `editor.html`
  
  以前 `apps/mcp-server/editor.html` 里是一份**写死的 22 项**数组，九个版式原语
  （`:::bleed` / `:::screen` / `:::overlap` / `:::vtext` / `:::fold` / `:::hero` / `:::hscroll` /
  `:::split` / `:::col`）一条都不在面板里 —— 想插一屏色块或一条横滑画廊，只能在 Markdown 面板手打，
  还得自己猜参数名。旁边那句注释「数量从 catalog 实时取，不写死」是错的（只有自定义组件走接口）。
  
  - 新端点 `GET /editor/api/palette`：返回 catalog 每个组件的 `name` / `category` / `summary` /
    `example`，以及 `selectText`（示例里第一个 `key="value"` 的值）。`/editor/api/components`
    语义不动，仍专指「我的组件」。
  - 面板按分组（图片 / 结构 / 装饰 / 交互 / 文章级 + 我的组件）列出全部组件，点一条插入
    catalog 的 `example`，并**选中第一个参数值**，落地就能覆盖。接口失败时只显示「我的组件」，
    不白屏。
  - 顺带修 `progress` 的 catalog 示例：它带着 `tone="primary"`，而 `progress` 没有 `tone` 参数
    （新增的渲染断言直接把它报出来了）。渲染器行为、主题、发布链路都没动。
  
  三层测试：接口层（真 HTTP，断言含全部 catalog 组件与九个版式原语、示例非空且开标签就是该组件）、
  渲染层（每条 `example` 真渲染，断言**无诊断**）、入口层（起 `dist/index.js` 真进程验这条路由）。
  另有 `pnpm brand:check` 新增一组防回退：`editor.html` 不得再出现手抄的 `insertBlock(':::名字…')`，
  且必须调用 `/editor/api/palette`。
- @stylewx/theme@0.8.4

## 0.8.3

### Patch Changes

- 92374b4: 色块里的行内 `code` 药丸现在跟随色块的配色（真文章 REPORT §2.1 ⑥）
  
  深色主题的 `code` 是「深底 + 亮蓝字」的药丸，放进纸白色块里仍是深底药丸 ——
  `recolorText()` 只改 `color`，而药丸是自带底色的盒子。现在 `:::screen` / `:::col` / `:::overlap`
  给了**显式 `bg`** 时，药丸的底色 / 字色 / 描边由该块的 `bg`/`fg` 派生，并且**硬保证**
  字与药丸底对比度 ≥ 4.5:1（WCAG AA 正文级）：暗处不够就往字色的反方向偏，仍不够才把字往黑/白推。
  派生色全部算成实色 hex，不依赖 alpha（微信端 alpha 表现不稳）。
  
  - 新参数 `code-tone="inherit | keep"`，默认 `inherit`；`keep` 退回旧行为。
  - **没给显式 `bg` 时一条声明都不加**：跨版本逐字节比对 36 主题 × 5 篇样例 = 180 份产物，
    剥掉 `code` 样式后 180/180 与父提交完全相同（变化只发生在显式 `bg` 那一档）。
  - `pre`（代码块）及其中的 `<code>` **不跟随**（整块深底 + 语法字色是一对，语义上是独立组件；
    详情与实测色值见 `docs/design/poster-layout.md` §35.20）。
  - 未上真机：Android / iOS 都未验，只验了本地 Chromium 的计算样式与版面几何。
- fa5828a: 参数名写错不再静默失效：`:::名字{参数}` 里出现 catalog 没有的参数键时产出一条 **warning** 诊断（不进 error、不拦发布），信息里带组件名、参数名与该组件的合法参数列表。`style`（实例级覆盖）、自定义组件、旧语法别名三类合法写法不报。
  
  同批新增文档 ↔ catalog 参数漂移闸门 `pnpm check:skill-params`（`scripts/ci/check-skill-params.mjs`）：把 `SKILL.md` / `references/*.md` 里的 `:::名字{参数}` 与 `packages/components/src/catalog.ts` 逐字比对，不一致就 `exit 1` 并指出 `文件:行`。渲染产物字节不变。
- @stylewx/theme@0.8.3

## 0.8.2

### Patch Changes

- 1ac64c4: 版式原语补五处真文章实测出来的缺口（全部缺省退化，不给新参数时渲染结果与 0.8.1 逐字节相同）
  
  一次真文章逐屏排版（12 屏海报稿）撞出来的五件事，现在都有参数了，不用再绕：
  
  - **`:::hero{board}` + `board-bg` / `board-fg` / `board-pad`**：正文变成一条**贴满块宽、不透明**的实底文字板
    （底色 + 内边距，左右与贴边那一侧用等值负外边距抵消 `pad`）。封图自带标题字时，再叠大字不会再两层字打架。
    `board` 也可写 `start` / `center` / `end` 覆盖文字位置。文字仍在普通流里，不输出 `position`。
  - **`:::hero{bg-position}`**：背景图铺放位置（`center` / `top` / `50% 20%`）。`aspect` 只能整体裁，
    取不到「只露图的上半幅」——那要靠它。只收 CSS 关键字，写歪了忽略并报诊断（值里带引号会让微信清空整条 `style`）。
  - **`:::overlap{edge}`**：与 `:::bleed` **同一套**出血算法（`bleedInset` + `200% !important` 兜底）。
    压在全幅图上的卡片不用再套一层 `screen{pad=0 edge=screen}` 才能贴边。
  - **`:::hscroll{aspect}`**：画廊里每张图统一比例（`<img>` + `aspect-ratio` + `object-fit:cover`，裁切而非压扁）。
    定宽项 + 混比例图会在带子下沿留台阶，给比例就齐了 —— 不用再为版式换图。
  - **`:::image{gap}`**：图片的下外边距可去（以前写死成主题块间距 16px）。放进拼贴列时写 `gap="0"` 就贴死，
    不用再把列底色凑成截图纸色去把它藏掉。
  - **`:::screen{text-pad}`**：把「容器内边距」与「内容内边距」拆成两个参数。`pad` 管底色边界（出血屏里写 0 让图铺满），
    `text-pad` 只加在文字块上（图片与嵌套组件不吃）。出血屏里因此不用再手算 `hscroll{edge}` 去抵消。
  
  退化验证：本分支父提交与本次改动，对工作区 20 篇文章 + 3 篇覆盖全部原语/组件的样本 × 36 套预置主题
  共 **828 份**渲染产物做逐字节比对，全部相同；原稿 12 屏截图与整页截图（PNG）也逐字节相同。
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

### Patch Changes

- Updated dependencies [0b7379f]
  - @stylewx/theme@0.8.0

## 0.7.2

### Patch Changes

- @stylewx/theme@0.7.2

## 0.7.1

### Patch Changes

- 8ab8a0c: `brand_attach_assets` 的 `from` 参数说明改为指向工作区（`<工作区>/brand/motion`）；
  `search` / `music` 组件的工具文案与注释里的示例换成中性示例（不再写真实号名 / 文章名 / 曲名）。
  
  品牌图源（头/尾图、logo）不再住在仓库里：私人产物（文章 / 品牌图源 / `.env` / 本机产物 /
  探针夹具里的账号数据）一律放 `STYLEWX_WORKSPACE`（默认与仓库同级 `../stylewx-workspace`），
  路径统一从 `assets-src/paths.mjs` 解析。仓库侧新增路径级闸门 `pnpm check:private`
  （详见 docs/design/repo-hygiene.md §34）。
- @stylewx/theme@0.7.1

## 0.7.0

### Minor Changes

- 5a626d6: 10 套社区流行样式、表格 block、tech-minimal 换掉默认科技蓝、三个组件重做。
  
  ## 10 套社区样式（编辑器里可挑）
  
  GitHub 文档、GitHub 深色、Tailwind `prose`、Water.css、new.css、Sakura、Pico、LaTeX 论文、
  Tufte 长文、doocs/md「优雅」。**按各自上游的原值实现**（颜色/字号/边框/表格线都取自源头，
  只把无法内联表达的部分换成等价写法）—— 一旦掺我们的配方，十套都会变成「我们那套默认 + 换个色」，
  挑主题时的参照作用就没了。出处与许可（九个 MIT + doocs WTFPL）逐套写在 `community-presets.ts` 文件头。
  
  三处刻意的偏离：正文字距统一 0.04em（中文更耐读）；不用 `box-shadow` / 渐变（GRAY 档与白名单外属性）；
  纯黑 `#000` 换成近黑（实测微信会把 `color: #000000` 整条吞掉）。
  搬不过来的两处写在文档里而不是硬凑：Tailwind 的反引号（伪元素）、Water.css 的斑马纹与 Tufte 的旁注
  （需要 `tr` / 旁注定位）。
  
  ## 表格 block
  
  `table` / `th` / `td` 补上了（`EXTRA_BLOCK_NAMES`，**可选**）：判据是「默认基线里有的就是可选」——
  自建主题（默认基线、6 套原创、10 套社区）都带表格，而 `wemd-presets.ts` 那 20 套是生成文件，
  把它们算成必需会让整批红掉，不设只是回到旧行为。表头底色也做成可选（`Palette.tableHeadBg`）：
  GitHub / Tailwind 的表头本来就没底色。默认样式三线或全框都能表达，不需要新机制。
  
  ## tech-minimal：换掉 `#0b6bff`
  
  那个蓝正是 SKILL 里「被用烂清单」点名的那一支，一个仓库不该一边教 agent 别用默认科技蓝、
  一边把它当默认主题。新配色是石板灰墨 + 工程绿 `#047857`（取自 ui-ux-pro-max 给「developer tool
  文档站」的推荐，但把强调色的明度压到 700 档：推荐里的 `#22C55E` 在白底上对比度约 2.2:1，
  当文字色不合格）。代码块走深色底（石板 800 + 亮灰字）；标题不再各加一条竖线。
  `dark-code` 顺手补上 `pageBackgroundColor` —— 深色整页主题没有页底时，白底上的暗色字不可读。
  
  ## 三个组件重做（card / callout / quote）
  
  三者原来都是「同款浅底 + 左色条 + 圆角」，读者分不出哪块是强调、哪块是容器。现在按语义分成三种形状：
  
  - **card** = 有边界的**容器**：四面细边框 + 圆角 + 标题下一条发丝线，`tone` 只染标题前的小竖条。
  - **callout** = 贴着左线的**提示**：4px 色线 + 浅底 + 只在右侧收圆角，没有外框。
  - **quote** = **引文**：没有盒子也没有底 —— 大引号 + 正文 + 落款上方一条发丝线。
  
  ## 其它
  
  - `renderMarkdownToHtml` 的默认配色（未传主题时）跟随 tech-minimal 一起换。
  - 预置主题从 26 套变 36 套，品牌 banner 上的数字由代码算出（`pnpm brand:assets` 已重新生成）。
  - `docs/assets/theme-library.png` 重截；`capture-theme-library.mjs` 修掉「固定等 2800ms + 只截弹层」，
    改成等预览真的渲染完 + 截整个视口（含页脚版本号）。
  - 新增 `packages/service/scripts/theme-sheet.mjs`：多套主题并排的对比图（挑主题用）。
- 41bda5c: 新增 `:::music` 音乐占位组件：发布时**自动插入**微信原生播放器（无需人工）。
  
  与 `:::video` 相反 —— 音乐不需要人工点。实测（`docs/design/platform-widgets.md` §26）：把旧草稿
  `draft/get` 里的 `<mp-common-clmusic …>` 标签直接 `insertHTML`，编辑器完整保留；
  保存后再读回仍完整。两条插入路径：`source`（原样标签，首选）/ `clue`（关键词搜索）。
  
  两个组合性修复（同一个根因，铁律⑨）：
  
  - `injectMarker` 改用引号感知扫描找开标签结尾。此前用 `indexOf('>')`，而 `escapeAttr`
    刻意不转义 `>`，属性值里出现裸 `>` 时开标签会被提前截断，把后续属性写进那个属性的值里
    —— 渲染产物里会多出一段可见的垃圾文本。音乐组件第一次把整段 HTML 当属性值存才踩到。
  - `@stylewx/publisher` 新增 `stripHtmlTags()` 并在 `computeDigest` 使用。此前的
    `/<[^>]+>/g` 会被属性里的 `>` 骗到，把标签文本当正文写进文章摘要。
- bd3e695: 新增 `:::search` 推荐搜索组件（发布时自动插入）+ 三处平台限制防线。
  
  与 `:::music` 同族：数据自包含的 `<mp-common-search>`，可离线合成、零交互插入
  （`docs/design/platform-widgets.md` §28）。昵称与头像**不写进 Markdown**，发布时调 `getaccountbasicinfo` 现取
  —— 昵称不一致就是导流到别人的号，且 `qlogo.cn` 头像直链会随换头像失效。
  
  实测拿到两个反直觉的约束，都做成了防线：
  
  - 搜索词限 **16 单位、全角算 2**（汉字最多 8 个 / 英文最多 16 个），**不是**提示文案说的
    「16 个字符」。超限时保存被平台拦、错误只以浮层出现、URL 无 appmsgid，极易误判为「保存坏了」。
    新增 `overlongSearchKeywords()` / `searchKeywordUnits()` 在渲染期报 error。
  - 必须**注入前预替换**，不能注入后再插：占位块后紧邻含 `<svg>` 的尾图，所有
    `execCommand` 二次插入策略都会把块塞进 svg 内部（六种全测）。
  
  顺带修的两处：
  
  - `publish-via-browser.mjs` 把**组件 error 诊断**当发布闸门（此前只看 validation，漏掉诊断），
    且保存后读不到 `appmsgid` 时直接 fail（此前只打印「请确认」，会误报成功）。
  - `theme-previews.ts` 去掉写死的「内置 24 个组件」（会漂）。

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
