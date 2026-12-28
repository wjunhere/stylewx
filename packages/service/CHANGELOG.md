# @stylewx/service

## 0.9.0

### Patch Changes

- 17f093c: 编辑器、MCP 和 REST 发布前统一检查正文，跳过预览截图。组件报错、校验失败或图片无法搬运时停止建稿。关闭自动搬运时，需上传的图片也会阻止建稿。编辑器忽略过期预览结果。
- 6dce419: 主题库和组件库损坏时会报错并保留原件。保存时使用跨进程文件锁和原子替换，避免并发更新丢失或写入中断导致文件截断。
- 01b224a: 收紧入口与 service 边界：编辑器端点的渲染、HTML 导入、上传图片处理、文章读取、封面生成与品牌包字节导入导出下沉到 service；生成主题保存与发布本地图片解析由 service 统一提供，编辑器和 REST 不再各写一份规则。
- d1a9242: 新增统一的渲染编译入口：`compileMarkdown` 每次只解析一次组件树，并复用同一轮的主题校验、组件树与诊断；`renderPreview` 与 `renderFragment` 共享同一份编译结果，片段渲染不再二次解析 Markdown，公开 API 与输出保持兼容。
- Updated dependencies [ae54e7c]
- Updated dependencies [17f093c]
- Updated dependencies [beb13fb]
- Updated dependencies [beb13fb]
- Updated dependencies [0f5b3ec]
- Updated dependencies [d1a9242]
  - @stylewx/components@0.9.0
  - @stylewx/publisher@0.9.0
  - @stylewx/theme@0.9.0
  - @stylewx/core@0.9.0
  - @stylewx/preview@0.9.0
  - @stylewx/validator@0.9.0

## 0.8.4

### Patch Changes

- Updated dependencies [833f0a7]
  - @stylewx/components@0.8.4
  - @stylewx/core@0.8.4
  - @stylewx/preview@0.8.4
  - @stylewx/publisher@0.8.4
  - @stylewx/theme@0.8.4
  - @stylewx/validator@0.8.4

## 0.8.3

### Patch Changes

- Updated dependencies [92374b4]
- Updated dependencies [fa5828a]
  - @stylewx/components@0.8.3
  - @stylewx/core@0.8.3
  - @stylewx/preview@0.8.3
  - @stylewx/publisher@0.8.3
  - @stylewx/theme@0.8.3
  - @stylewx/validator@0.8.3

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
- Updated dependencies [1ac64c4]
  - @stylewx/components@0.8.2
  - @stylewx/core@0.8.2
  - @stylewx/preview@0.8.2
  - @stylewx/publisher@0.8.2
  - @stylewx/theme@0.8.2
  - @stylewx/validator@0.8.2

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
  - @stylewx/components@0.8.1
  - @stylewx/core@0.8.1
  - @stylewx/theme@0.8.1
  - @stylewx/validator@0.8.1
  - @stylewx/publisher@0.8.1
  - @stylewx/preview@0.8.1

## 0.8.0

### Patch Changes

- 0b7379f: 修一批会静默毁掉正文、或让发布静默半成功的问题，并给两处「静默」加硬拦截。
  
  **正文/渲染**
  - `publish-via-browser.mjs --theme <主题名>` 之前必崩（`homedir` 未导入，只走预设名或已保存名这条路就会 `ReferenceError`）。
  - 浏览器通道注入前把 `<pre>` 内换行焊成 `<br>`：微信编辑器保存时剥掉 `white-space`，代码块所有行会挤成一段（新增 `scripts/lib/wechat-html.mjs`）。
  - 编译器给 `pre` 兜一层 `text-align: left`：正文容器默认 `justify` 会把等宽字体长行拉出大空隙；主题显式声明则不改。
  - `/editor/api/asset/` 补 `Access-Control-Allow-Origin: *`：微信编辑保存时会用 XHR 抓外链图，跨源被拦后保存「成功」但草稿里没有内容。
  
  **硬拦截（不再静默半成功）**
  - 浏览器通道注入前先确认编辑器是空的（剔除编辑器的占位 widget），有内容就中止、不保存；注入后校对 `img`/`pre` 数量，DOM 少于源 HTML 即中止。
  - `save_article` 遇到 `%file` / `@file` 这类文件引用写法直接报错（原来会把它当正文原样落盘成垃圾文件，还报成功）。
  
  **图片管道（`prepareImage`）**
  - 唯一触发条件改成「体积超 `maxBytes`」：**不再**因为「最长边 > 1600」这个没有平台依据的常量砍像素；不超预算的图连浏览器都不起。
  - 超预算时**先保像素**：不透明的图先试原尺寸转 JPEG（质量阶梯 0.88→0.68），进预算就停；透明的留 PNG 缩像素（长边不低于 800）。
  - 压完比原图还大（截图类 PNG）就回退原图并标 `fellBack`；压到底仍超预算则标 `overBudget`（不再静默当成功）。
  - 免压通道用新增的 `readImageSize()`（PNG/GIF/JPEG/WebP 文件头解析，不启浏览器）报真宽高，不再返回 `0×0`。
  - `upload-image` 的响应体透传 `overBudget` / `fellBack` / `jpegQuality`：这三个值存在的意义就是给调用方分支用，
    只拼进 `note` 中文句子等于让人解析字符串。`overBudget` / `fellBack` 是**必填布尔值**（不再靠 `undefined` 表达「否」）。
  - `upload-image` 的原图体积提示改用上传字节计算（原来会显示「707KB → 707KB」）。
  - 破坏性变更：`PrepareImageOptions.maxEdge` 与 `quality` 已移除；`PrepareImageResult` 新增 `overBudget`。
  
  **主题库来源标记**
  - `themes.json` 新增旁挂的 `origins`（`agent` / `brand:<名字>`）；`deleteTheme` 拒绝删除品牌派生主题（`brand_apply` 会幂等补回），也拒绝删除没有标记的存量主题，除非显式 `allowUnknown`。
  - `verify-drafts.mjs` 只检查稿子里**真的存在**的组件：一头一尾都在才比对字母（只放尾图不再误报「不同字母」），没放推荐搜索就不再判它✗。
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
- Updated dependencies [0b7379f]
- Updated dependencies [85191f3]
  - @stylewx/theme@0.8.0
  - @stylewx/preview@0.8.0
  - @stylewx/validator@0.8.0
  - @stylewx/components@0.8.0
  - @stylewx/core@0.8.0
  - @stylewx/publisher@0.8.0

## 0.7.2

### Patch Changes

- @stylewx/components@0.7.2
  - @stylewx/core@0.7.2
  - @stylewx/preview@0.7.2
  - @stylewx/publisher@0.7.2
  - @stylewx/theme@0.7.2
  - @stylewx/validator@0.7.2

## 0.7.1

### Patch Changes

- Updated dependencies [8ab8a0c]
  - @stylewx/components@0.7.1
  - @stylewx/core@0.7.1
  - @stylewx/preview@0.7.1
  - @stylewx/publisher@0.7.1
  - @stylewx/theme@0.7.1
  - @stylewx/validator@0.7.1

## 0.7.0

### Minor Changes

- 42d23b1: 品牌可分发：`.brand` 包（打包 / 校验 / 安装）+ 资产规则 + 重名策略。
  
  **之前缺什么**：品牌档案是一个目录，没法发给别人；`logo` / `coverImage` 存的是
  `mmbiz.qpic.cn` 直链，把它打包发给别人会把**上一个账号的 CDN 链接**一起发出去。
  
  **包格式**：`.brand` = zip，内含 `manifest.json`（`formatVersion` / `kind` / `engine` /
  每个文件的 sha256）+ `brand.json`（= profile.json + `formatVersion` / `assets` / `renamedFrom`）
  + `brand.md`（人的文档，逐字节带过来）+ `assets/`（只有身份位图）。**`source/` 默认不进包**
  （分发品牌 ≠ 交接源码），要交接用 `--with-source`。
  
  **判据不靠后缀**：`.brand` 只是提示，真正判据是 manifest 的 `kind` + `formatVersion`。
  所以 `.brand` / `.stylewx` / `.zip` / `.txt` 都能装；改了后缀的普通文件会被明确拒绝。
  
  **三条资产规则**：
  
  1. `logo` / `coverImage` 从 URL 改成**包内相对路径**（新增 `brand_attach_assets` /
     `stylewx brand attach` 把图片落进品牌目录 `assets/`）。
  2. **导入时拒绝一切远程 URL 资产**（否则一个包就能让导入方去请求任意地址），
     也拒绝 `../` 与绝对路径。
  3. 发布得到的微信 CDN 链接记 `.published.json`，**不回写 profile** —— 重打包不会把
     上一个账号的链接发给别人。
  
  **三条重名规则（重点是幂等）**：
  
  1. 组件撞名 → 加品牌后缀 `x--<brand>`，原名记进 profile 的 `renamedFrom`
     （`brand_apply` 会把它一并返回，让 agent 用对名字）。顺带修掉一个洞：
     导入不再沿用 `brandApply` 的无条件覆盖，不会悄悄覆盖你自己的同名组件。
  2. 品牌名撞名（不同来源）→ 加数字后缀 `-2`，侧车 `.origin.json` 记 `origin`，
     **绝不无声覆盖**（档案里有人写的散文与迭代记录）。
  3. 同一品牌再次导入 = **升级**：按 `name` + `origin` 认亲、原地替换，
     只有第一次才可能加后缀 —— 反复导入不会攒出 `-2 -3 -4`。
  
  **新增工具与命令**
  
  - MCP：`brand_export` / `brand_validate`（dry-run）/ `brand_import` / `brand_attach_assets`
  - CLI：`stylewx brand pack|attach|validate|install`（与 MCP 共用 service 实现）
  - REST：`GET /brands`、`GET /brands/:name`、`GET /brands/doctor`、
    `POST /brands/{validate,export,import,attach-assets}`
  - 编辑器「品牌档案」面板：加导出 `.brand` / 导入 `.brand…`（导入先校验再安装）
  
  **顺带修的**：
  
  - **发布通路回归（P1 自己引入的）**：`coverImage` 改成包内相对路径后，**发布在封面这一步炸**。
    正文图片走 relocate 的 `resolveLocal` 钩子，封面走的却是 `downloadImage`（无条件当 URL）。
    现在两处**共用** `@stylewx/service` 的 `resolveLocalImage`；相对路径以 `brand` 为基准，
    缺基准时明确报错（不伪装成网络失败）。编辑器、MCP `publish_draft`、REST `/drafts`
    三处都补齐（之前只有编辑器传了钩子）。
  - `brand doctor` 现在也检查资产（远程 URL 是警告、指向的包内文件不存在是错误）；
    `brand.md` 的自动段在改过 profile 事实后（如 attach 改 logo）会被同步，
    否则 doctor 会立刻报漂移。
  - `scripts/brand/gen-brand-assets.mjs` 里的工具/组件/主题数改为从代码算
    （banner 上原本写着「22 工具 · 22 组件」，实际已是 28 / 26）。
  
  **新增参数**：`publish_draft` 与 `POST /drafts` 多一个可选 `brand`（相对路径封面的解析基准）。
  
  **测试与闸门补强**：
  
  - `src/cli.ts` 拆成纯函数 `runCli(argv, io)` + 一层壳（`isEntry()` 守卫 + `process.exit`）。
    旧版顶层就 `process.exit`，**这文件根本无法被 import**，所以 200 行闸门逻辑一条测试都没有。
    现在 28 条用例（含真子进程验退出码）。
  - `POST /brands/export` 与 `POST /brands/attach-assets` 的 REST 用例（之前无）。
  - `check:artifact` 新增「CLI 产物」段：**真跑** `dist/cli.js`。
    之前所有闸门只检查 `dist/cli.js` 在不在，从没跑过它 —— 足以放过一个完全起不来的 CLI。
  
  **新增依赖**：`fflate`（纯 JS zip，无原生依赖）、`semver`（判 `engine` 断言）。
- 42d23b1: 品牌三方一致性闸门（`brand doctor`）+ 品牌宪法自动段 + 编辑器品牌面板。
  
  **修的什么**：品牌信息同时写在三处，此前没有任何东西检查它们一致 ——
  品牌目录 `~/.stylewx/brands/<name>/`（真源）、`themes.json`（编辑器主题下拉的副本）、
  `components.json`（渲染 `:::名字` 的副本）。实测两处真漂了：
  
  - `hippie-youth` 的 `brand.md` 里写着「C『行囊』…一人背行囊走出灯下」，而 C 两轮前已改成
    「远山」（去掉人影）。**人是照 brand.md 理解品牌的**，这份文档是错的。
  - `ink-ledger` 的三个组件从来没同步进 `components.json`（早期建档案时还没同步逻辑），
    编辑器里 `:::ink-quote` 根本渲染不出来。
  
  **怎么做**：
  
  - 新增 `brand-doc.ts`：`brand.md` 拆成**自动段**（`<!-- stylewx:auto palette -->`…`<!-- /stylewx:auto -->`，
    由程序从 profile 生成）与**人写的段**（定位 / 色彩论证 / 语气 / 禁忌）。同步只替换自动段，
    段外字节原样保留 —— 这是「人的散文不会被覆盖」的保证。
  - 新增 `brand-doctor.ts`：`brandDoctor`（只读检查）/ `brandFix`（只修能从真源重算的东西，
    绝不碰 profile.json）/ `brandOverview`（编辑器用）。
  - 新增 MCP 工具 `brand_doctor`（`fix: true` = 修自动段与副本）。
  - 新增 CLI `stylewx brand list|doctor`（与 MCP 共用 service 实现；闸门类命令需要退出码）。
  - 新增 `pnpm check:brands` / `pnpm check:brands:fix`，已接进 `pnpm brand:check` 与 CI。
  - 编辑器新增「品牌档案」面板（只读：列出 / 看 brand.md / 预览 / 应用），
    API `/editor/api/brands` 与 `/editor/api/brands/apply`。
  
  **学习记录不再要求逐字一致**：人在 `brand.md` 的迭代记录里会续写子级细节（实测一条记录
  带了 5 条补充），而 profile 只存一句话摘要。要求一致会把「补充细节」变成闸门错误，逼人删细节；
  所以 learnings 只判「缺失」，不判漂移。
  
  **注意**：`brand.md` 里的自动段改它会被下一次同步覆盖；要改事实请改 profile
  （`brand_save` / `brand_learn`）或跑 `pnpm check:brands:fix`。
  
  **补充：游离组件检查（`component_orphan`）**
  
  `brand doctor` 现在还会比对**全局组件库 ↔ 各品牌档案**：在全局库里却**不属于任何品牌**的
  组件会被报出来。
  
  为什么需要：`.brand` 包只带 `profile.components` 里列的组件。游离组件不会随任何包走 ——
  本机渲染正常（全局库里有），装到别的环境就退化成普通 Markdown。
  
  实测就是 `hip-quote`：品牌自己的收尾配方里写着它（`brand.md` 迭代记录）、文章也在用，
  但它只躺在 `~/.stylewx/components.json` 里。本机一直看不出问题，直到把包装进干净环境才报
  「未知组件「hip-quote」，已按普通 Markdown 渲染其正文」。
  
  两种报法：
  
  - 名字能对上一个品牌的前缀（`hip-` / `ink-` / `wx-`，由该品牌已有组件名推出）→ 报在那个品牌名下
  - 对不上任何前缀 → 全量体检时汇总报一条（需要人来决定归哪个品牌）
  
  是**警告不是错误**：doctor 无法知道哪篇文章用了它，所以不拦闸门。
- 6bdcf91: 色板自动段覆盖全量 token、打包前自包含预检、品牌档案段外副本清理。
  
  **修的什么**：品牌档案的自动段只覆盖「清单里列了的」东西，没列的就只能留在段外 ——
  `palette` 段只列 5 个 token（primary / text / accent / cardBg / divider）时，
  人在文档里补的第 6 个 token（`stylewx-craft` 的 `pageBackgroundColor`）无处可去，
  段外于是永远清不干净。三个品牌都照同一套手法清完了（写「只含人写内容」的 doc →
  `brandSave` 重算自动段）：`hippie-youth` 200 → 105 行、`ink-ledger` 87 → 68 行、
  `stylewx-craft` 95 → 67 行。
  
  **怎么做**：
  
  - `brand-doc.ts` 的 `PALETTE_TOKENS` 跟着主题 schema 的**全部颜色 token** 走（9 个）。
    `brand-doc.test.ts` 直接拿 `themeTokensSchema` 推出颜色 token 集合来比对（不是跟另一份
    手写清单比），漏一个、多一个都红 —— 两边都用变异验证过确实会红。
  - `packBrand` 打之前跑一次**自包含预检**：调 doctor 同一个 `scanOrphanComponents`
    （不另写一份前缀规则），把「看着属于这个品牌、却不在档案里」的组件从 `PackResult.warnings`
    回给调用方 —— CLI 打成 `! …`、编辑器导出后显示在品牌面板、REST 与 MCP 原样返回。
    **只警告不拦**：无法知道哪篇文章用了它，拦下打包只会让人连档案都交不出去。
    前缀推不出来（组件不足 2 个 / 没有共同前缀）时不查也不报。
  - 编辑器导入 `.brand` 成功后重新拉一次主题列表：`brandApply` 那条路（点「应用品牌」）拉了、
    导入那条漏了，表现是导完下拉里看不到，要再点一次「应用品牌」才出现。
  - `SKILL.md` 补「品牌打包与分发」一节，并把规则写死：**品牌组件必须通过 `brand_save` 归档案，
    否则不会随 `.brand` 包走**（就是 `hip-quote` 那个坑：本机渲染正常，装到别的环境退化成普通 Markdown）。
  
  **段外那点独有事实没丢**：`ink-ledger` 的「头图含 logo」折进组件 `description`（它原本只存在于
  段外那一行），`stylewx-craft` 的 pageBg 由 palette 段接走（那句「深色模式可读」的理由本来就在
  迭代记录里）。

### Patch Changes

- 1fd0164: 品牌头/尾图 B、C 重做：去掉人影、加几何碰撞校验。
  
  - **C 从「行囊」改为「远山」**：删掉剪影小人（被两次批「太简陋」），改为三层实心山
    + 一盏灯立在平台上。山的区分靠「画面主导色」：A 纸白亮 / B 暖灰纸暖 / C 夜蓝暗。
  - **B 改为纯线描**（夜蓝细线画在暖灰纸上），与 C 的实心剪影形成**语法对比**，
    不只是底色不同。同色板、同母题（灯 + 地平面 + 山），仍是一套系统。
  - 新增 `assets-src/check-collisions.mjs`：用浏览器 `isPointInFill/isPointInStroke`
    精确判定装饰元素是否压到文字。此前「山脊线穿过副标题」「云带压住 HIPPIE」这类错误
    缩略图看不见、放大 4 倍才看见，靠肉眼漏了 4 次；bbox 相交法又会把「文字在山上方的
    填充山体」误判成碰撞（山的 bbox 是大矩形）。点内判定 + 排除底色矩形后无假阳性。
    退出码非零，可直接当发布前闸门。
  - `lampHead` 的 `halo` 默认值从 true 改为 **false**：光晕是「大面积 + 低透明度暖色填充」，
    深色底必变灰褐（铁律⑩）。浅色底需要时显式传 true。
- 65b8e23: 品牌闸门不再假绿：一个品牌都没找到时标记 `skipped`，并停止说「三方一致」。
  
  **症状**：`check:brands` / `brand doctor` 在「0 个品牌」时印着「✓ 三方一致（真源 ↔ 副本 ↔
  brand.md 自动段）」退出 0。实测触发过一次：`STYLEWX_BRANDS_PATH` 被指到空目录，闸门于是变成
  no-op，而报告看上去是全绿。而且那时它还会顺带报一条「全局组件库里 16 个组件不属于任何品牌」——
  零品牌时这是废话，真正的信号（什么都没检）反而没说出来。
  
  **怎么做**：`BrandCheckReport` / `BrandFixReport` 新增 `skipped`（`brands.length === 0`）；
  CLI 与 `pnpm check:brands` 遇到它改印
  
  ```
  ⚠ 没有找到任何品牌档案：本次什么都没检查。
    如果不是预期，检查 STYLEWX_BRANDS_PATH 是否被指到了别处。
  ```
  
  并且零品牌时不再汇总「游离组件」（那条只在真有品牌时才有意义）。
  退出码不变（CI 机器上没有品牌档案仍算通过——它确实没东西可检）。
  新增两条测试：零品牌时 `skipped=true` 且不报游离汇总；有品牌时 `skipped=false`。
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
- 74c2e87: 尾图统一简化为「纯文字 + 一条强调线」（与 A 同构）。
  
  B、C 的尾图此前各自带一整套图形（B 双山脊线 + 灯 + 受光弧；C 三层山 + 灯 +
  受光弧 + 月亮）。头图已经承担了「画面」的角色，尾图再画一遍场景，两图并排看
  反而互相抢戏。简化后三套尾图的差异只由底色承担（A 纸白 / B 暖灰纸 / C 夜蓝），
  C 保留一枚弦月——夜蓝底上没有月亮不成立，且它远离文字区。
  
  尾图 animate 数 21/23 → 15/15。
- Updated dependencies [42d23b1]
- Updated dependencies [5a626d6]
- Updated dependencies [3f68b60]
- Updated dependencies [41bda5c]
- Updated dependencies [bd3e695]
  - @stylewx/publisher@0.7.0
  - @stylewx/theme@0.7.0
  - @stylewx/core@0.7.0
  - @stylewx/components@0.7.0
  - @stylewx/preview@0.7.0
  - @stylewx/validator@0.7.0

## 0.6.0

### Patch Changes

- @stylewx/components@0.6.0
  - @stylewx/core@0.6.0
  - @stylewx/preview@0.6.0
  - @stylewx/publisher@0.6.0
  - @stylewx/theme@0.6.0
  - @stylewx/validator@0.6.0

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
  - @stylewx/preview@0.5.0
  - @stylewx/publisher@0.5.0
  - @stylewx/theme@0.5.0
  - @stylewx/components@0.5.0
  - @stylewx/core@0.5.0
  - @stylewx/validator@0.5.0

## 0.4.1

### Patch Changes

- @stylewx/components@0.4.1
  - @stylewx/core@0.4.1
  - @stylewx/preview@0.4.1
  - @stylewx/publisher@0.4.1
  - @stylewx/theme@0.4.1
  - @stylewx/validator@0.4.1

## 0.4.0

### Patch Changes

- @stylewx/components@0.4.0
  - @stylewx/core@0.4.0
  - @stylewx/preview@0.4.0
  - @stylewx/publisher@0.4.0
  - @stylewx/theme@0.4.0
  - @stylewx/validator@0.4.0
