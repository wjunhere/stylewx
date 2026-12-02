/**
 * 组件目录（供 AI 查阅 / MCP 工具返回 / 编辑器组件面板使用）。
 * 这是「让 AI 知道有哪些组件、怎么写」的单一事实来源。
 */

import { TONES } from './palette.js'

/**
 * `tone` 类参数的合法取值。
 *
 * 直接由 `palette.ts` 的 `TONES` 派生，不另抄一份字面量：`resolveTone()` 只认这 7 个名字，
 * 写别的会**静默回退到 primary**。以前这里写的是「颜色名」这种模糊说法，
 * 导致编辑器给不出可选项、agent 也无从知道到底能填什么。
 */
const TONE_CHOICES = TONES.join(' | ')

export type ComponentCategory = 'image' | 'structure' | 'decor' | 'interactive' | 'article' | 'custom'

export interface ComponentPropSpec {
  name: string
  type: string
  description: string
  default?: string
}

export interface ComponentSpec {
  name: string
  category: ComponentCategory
  summary: string
  example: string
  props?: ComponentPropSpec[]
  notes?: string
  /**
   * 仅用于「组件库」预览的上下文前缀。
   *
   * 个别组件单独渲染不出东西（如 `toc` 读的是**全文**的标题，示例里只有空正文），
   * 预览就会是一片空白。这类组件用本字段补一段上下文；它**不进 example**，
   * 所以「插入到正文」「复制示例」拿到的仍是干净的最小写法。
   */
  previewPrefix?: string
  /** 支持的样式覆盖寻址键（root / * / 语义部位），由 COMPONENT_SLOTS 提供。 */
  slots?: string[]
}

export const CATEGORY_LABELS: Record<ComponentCategory, string> = {
  image: '图片',
  structure: '结构',
  decor: '装饰',
  interactive: '交互',
  article: '文章级',
  custom: '自定义',
}

export const COMPONENT_CATALOG: ComponentSpec[] = [
  // ---------------- 图片 ----------------
  {
    name: 'image',
    category: 'image',
    summary: '单张图片，支持图注条、圆角、阴影、点击跳转。',
    example: `:::image{src="https://example.com/a.jpg" caption="图注文字" caption-position="bar" rounded="true"}
:::`,
    props: [
      { name: 'src', type: 'url', description: '图片地址（发布时会自动搬运到微信素材库）' },
      { name: 'caption', type: 'text', description: '图注' },
      { name: 'caption-position', type: 'bar | overlay | none', description: '图注样式，bar=底部色条，overlay=贴底图注条', default: 'bar' },
      { name: 'rounded', type: 'boolean', description: '是否圆角', default: 'true' },
      { name: 'shadow', type: 'boolean', description: '是否投影', default: 'false' },
      { name: 'width', type: 'full | inset | 百分比', description: '图片宽度', default: 'full' },
      { name: 'href', type: 'url', description: '点击跳转链接' },
      { name: 'tone', type: 'dark | light', description: '仅当 caption-position="overlay" 时生效：贴底图注条用深底白字还是浅底', default: 'light' },
      { name: 'aspect', type: '比例', description: '图片比例（如 9/16、4/3、1）：海报的节奏由比例决定；**不给就按原图**，不输出比例声明；**Android 已验**能按比例裁切而不压扁（单机单次，iOS 未验，§35.17）' },
      { name: 'fit', type: 'cover | contain', description: '有了 aspect 后图怎么填：cover=填满并裁切，contain=完整显示、留底色；不给 aspect 时无效果', default: 'cover' },
      { name: 'gap', type: 'css 长度', description: '图下的外边距；拼贴列里想贴死就写 gap="0"（以前写死成主题块间距，列底色永远漏一条）。显式给了就连图自己的下边距一起归零（否则主题内联到 `img` 上的 16px 会从包层塌出去，参数等于没生效）', default: '主题块间距' },
    ],
    notes:
      '比例走 **`<img>` + `aspect-ratio` + `object-fit`**（不是背景图）：只有 img 才有 `alt` 与微信的点击看大图。' +
      '代价：`object-fit` 一旦在读者端被丢掉，图会被**拉变形**（人变胖/变瘦）—— 这是该路线的失败信号；背景图路线（B）的失败信号是整块不显示。两条的实测对比见 docs/design/poster-layout.md §35.16 ②。',
  },
  {
    name: 'gallery',
    category: 'image',
    summary: '多图网格，2~4 列，自动排布并显示小图注。',
    example: `:::gallery{cols="3" caption="图组说明"}
![图一](https://example.com/1.jpg)
![图二](https://example.com/2.jpg)
![图三](https://example.com/3.jpg)
:::`,
    props: [
      { name: 'cols', type: '1-4', description: '列数（默认按图片数量自动选 2 或 3）' },
      { name: 'caption', type: 'text', description: '整组图注' },
      { name: 'show-caption', type: 'boolean', description: '是否显示每张图的小图注', default: 'true' },
    ],
  },
  {
    name: 'hscroll',
    category: 'image',
    summary: '横向画廊：一排图可左右滑（overflow-x + 超宽内层，纯 CSS）；不写 scroll 就退化成纵向图片流。',
    example: `:::hscroll{scroll="true" item="70" hint="左右滑动查看"}
![第一张](https://example.com/1.jpg)
![第二张](https://example.com/2.jpg)
![第三张](https://example.com/3.jpg)
:::`,
    props: [
      { name: 'scroll', type: 'boolean', description: '显式开启横向滑动（不写 / 只有一张图 → 纵向图片流，不出滚动条）', default: 'false' },
      { name: 'item', type: 'number', description: '每项占容器宽度百分比（20~100）', default: '78' },
      { name: 'space', type: 'css 长度', description: '项间距（用子项右内边距实现，不用 flex gap）', default: '10px' },
      { name: 'gap', type: 'css 长度', description: '容器下外边距', default: '主题块间距' },
      { name: 'radius', type: 'css 长度', description: '图片圆角（不要写在滚动容器上）', default: '主题小圆角' },
      { name: 'hint', type: 'text', description: '滑动提示文案；hint=false 关掉', default: '左右滑动查看' },
      { name: 'hint-color', type: '颜色', description: '提示文案颜色（深色块里要传）', default: '主题弱文本色' },
      { name: 'edge', type: 'boolean | screen | number', description: '是否左右出血到容器边缘（同 :::bleed）', default: 'false' },
      { name: 'aspect', type: '比例', description: '画廊里每张图统一比例（如 8/5、4/3、1）：定宽项 + 混比例图会在带子下沿留台阶，给比例就按它裁切而不是压扁；不给则按原图' },
    ],
    notes:
      '结构逐字对照一篇**真机确认可滑**的已发布文章（docs/design/poster-layout.md §35.10）：' +
      '滚动容器 inline-block + width:100%，轨道 overflow:hidden + width:N% + max-width:N% !important，子项 inline-block + width:100/张数%。' +
      '轨道上那行 max-width 不能删 —— 读者端会把超过 100% 的 width 夹回去，夹了就没有可滚的余地（v1 就是这样真机不滑的）。' +
      '平台：**Android 已验**（小米 HyperOS / 微信 Android 客户端，单机单次）—— v2 结构真机滑得动；**iOS 未验**，换机型 / 微信版本要重新确认。本仓库仍验不了读者端手感：只保证结构同构、属性存活与退化行为。',
  },
  {
    name: 'image-card',
    category: 'image',
    summary: '图文卡片：左图右文或上图下文，带标题与描述。',
    example: `:::image-card{src="https://example.com/cover.jpg" title="卡片标题" desc="一句话描述" layout="left" href="https://example.com"}
:::`,
    props: [
      { name: 'src', type: 'url', description: '图片地址' },
      { name: 'title', type: 'text', description: '标题' },
      { name: 'desc', type: 'text', description: '描述文字' },
      { name: 'layout', type: 'left | top', description: '左图右文 / 上图下文', default: 'left' },
      { name: 'href', type: 'url', description: '点击跳转链接' },
    ],
  },
  {
    name: 'carousel',
    category: 'image',
    summary: '自动轮播图（SVG + SMIL，微信端真实播放，无需点击）。',
    example: `:::carousel{height="200" interval="3"}
![第一张](https://example.com/1.jpg)
![第二张](https://example.com/2.jpg)
:::`,
    props: [
      { name: 'height', type: 'number', description: '画布高度（viewBox 单位，宽度固定 320）', default: '200' },
      { name: 'interval', type: 'number', description: '每张停留秒数', default: '3' },
      { name: 'caption', type: 'text', description: '轮播下方说明' },
    ],
    notes: '微信会剥离 id，因此不能使用 SVG 渐变/裁剪引用；轮播用叠加 <image> + 错峰 opacity 动画实现。',
  },
  {
    name: 'video',
    category: 'image',
    summary: '视频占位块：标出「此处该有视频」。真视频发布后到公众号「视频 → 本地上传」放。',
    example: `:::video{src="https://example.com/cover.jpg" title="视频标题" caption="图注"}
:::`,
    props: [
      { name: 'src', type: 'url', description: '封面图地址（占位显示这张图 + 播放三角；发布时自动搬运到素材库）' },
      { name: 'title', type: 'text', description: '视频标题（写进占位标记，便于发布脚本 `--video` 定位）' },
      { name: 'caption', type: 'text', description: '图注' },
      { name: 'vid', type: 'text', description: '已插入真视频后的 vid（可选，仅作记录标记，不影响渲染）' },
      { name: 'hint', type: 'text', description: '无封面时显示的提示语', default: '视频将在发布时由编辑器插入' },
      { name: 'show-hint', type: 'boolean', description: '无封面时是否显示提示语', default: 'true' },
    ],
    notes:
      '微信正文无法通过 API 写入可播放的视频（实测：mpvideo 存活但渲染成 0×0，iframe/videosnap 直接被删）。' +
      '本组件只出占位块，并写入 data-swx-video / data-swx-video-title 标记，供发布脚本定位。' +
      '真视频在公众号编辑器点「视频 → 本地上传」放置（原生文件选择器，扩展驱动不了；' +
      'cua-driver 能自动填路径，但「打开」那一下必须人按）。' +
      '注意 API（add_material?type=video）传的视频微信标为「限菜单/自动回复」，在正文里永远是禁用态。详见 docs/DESIGN.md §20.10。',
  },
  {
    name: 'music',
    category: 'image',
    summary: '音乐占位块：标出「此处该有音乐」，发布时由脚本自动插入微信原生播放器（无需人工）。',
    example: `:::music{song="示例曲目" singer="示例歌手" clue="示例歌手 示例曲目"}
:::`,
    props: [
      { name: 'song', type: 'text', description: '歌名（占位块上显示，也写进标记供发布脚本核对）' },
      { name: 'singer', type: 'text', description: '歌手' },
      { name: 'clue', type: 'text', description: '搜索关键词（歌手 + 歌名）；脚本用它去音乐弹窗搜索并点选' },
      { name: 'source', type: 'text', description: '从旧草稿 draft/get 原样拿到的 <mp-common-clmusic> 标签（首选，零交互复刻）' },
      { name: 'caption', type: 'text', description: '图注' },
      { name: 'hint', type: 'text', description: '占位块上的提示语', default: '音乐将在发布时由编辑器插入' },
      { name: 'show-hint', type: 'boolean', description: '是否显示提示语', default: 'true' },
    ],
    notes:
      '与 `video` 相反：音乐**可以全自动插入**。实测（2026-10-12）：把旧草稿里的 <mp-common-clmusic> 标签直接 insertHTML → 编辑器完整保留；保存后 draft/get 读回仍完整，并补上 mp-style-type data-value=3（音频块标记）。' +
      '两条插入路径，由发布脚本按占位块的标记二选一：' +
      '① source 有值（从旧稿抄标签）→ 直接复刻，零交互、最稳；' +
      '② 只有 clue → 脚本走「音频 → 音乐」弹窗，在搜索框输入 clue → 点搜索 → 按歌名精确选中 → 插入。' +
      '注意：音乐弹窗的搜索**必须显式点一下放大镜按钮**，只填输入框不会触发查询（防抖实测 4s 也不发请求）。' +
      '两种路径的落地效果相同：读者端是可播放的微信原生音乐卡片。',
  },
  {
    name: 'search',
    category: 'image',
    summary: '推荐搜索：引导读者搜号内其他文章（读者端可点击，唤起搜一搜），发布时由脚本自动插入。',
    example: `:::search{title="推荐搜索"}
示例关键词
示例文章
:::`,
    props: [
      { name: 'title', type: 'text', description: '占位块标题', default: '推荐搜索' },
      { name: 'keywords', type: 'text', description: '搜索词，用 `|` 分隔，最多 4 个；省略则取组件正文每行' },
      { name: 'hint', type: 'text', description: '占位块提示语', default: '搜索组件将在发布时插入' },
      { name: 'show-hint', type: 'boolean', description: '是否显示提示语', default: 'true' },
    ],
    notes:
      '与 music 同族：**数据自包含**，可离线合成标签、零交互插入。实测（2026-10-12）：用 API 权威数据离线合成 → 保存 → draft/get 读回完整存活。' +
      '昵称与头像**必须发布时现取**（`getaccountbasicinfo` 的 `nickname` / `head_image_info.head_image_url`），所以本组件不落这两个字段：' +
      '① 昵称不一致就是导流到别人的号，必须校验；② qlogo.cn 头像直链会随换头像失效。' +
      '实测写朴素昵称（`示例 青年`）即可，微信保存时自己规范化成 `示例&nbsp;青年`——不需要自己转。' +
      '位置提醒：它是读者端**唯一带点击交互**的组件（外层 `custom_select_card`），应放**文末**。' +
      '平台上限 4 个搜索词，超出会被截断。',
  },

  // ---------------- 结构 ----------------
  // 版式原语（§35）：先搭版面、再放内容。它们与其它组件的存在理由不同 ——
  // 其它组件是「文字流里的一块」，这几个是「块怎么摆」本身。
  {
    name: 'bleed',
    category: 'structure',
    summary: '全幅块：去掉左右内边距，内部图片/色块 width:100% 铺满（整幅图屏的地基）。',
    example: `:::bleed{edge}
![整幅图](https://example.com/full.jpg)
:::`,
    props: [
      { name: 'edge', type: 'boolean | screen | number', description: '出血：true=贴到正文内框（主题页边距）；screen=贴到屏幕边（页边距 + 读者端 chrome，见 §35.12）；数字=显式像素，超上限自动收敛并告警', default: 'false' },
      { name: 'fill', type: 'boolean | screen | svh', description: '一屏高度：输出 min-height:100vh + 100dvh（Android 已验：≈阅读区高度，见 §35.11；iOS 未验）', default: 'false' },
      { name: 'pad', type: 'css 长度', description: '容器内边距（默认 0 —— 它就是「去内边距」的容器）', default: '0' },
      { name: 'gap', type: 'css 长度', description: '容器下外边距', default: '主题块间距' },
      { name: 'radius', type: 'css 长度', description: '圆角', default: '0' },
      { name: 'bg', type: '颜色', description: '底色' },
      { name: 'frame', type: 'boolean', description: '是否加发丝描边', default: 'false' },
      { name: 'flush', type: 'boolean', description: '是否清零内部图片的外边距/描边/圆角与包层外边距（主题的 img 规则会给每张图加外边距）', default: 'true' },
      { name: 'clip', type: 'boolean', description: '是否裁切超出圆角的内容', default: '有 radius 时 true' },
      { name: 'trim', type: 'boolean', description: '是否抵掉最后一块的下外边距（有圆角/描边时容器形成 BFC，边距不再折叠）', default: '同 clip' },
    ],
    notes: '横向出血有两道边界：贴正文内框（edge=true，Android 已验）与贴屏幕边（edge="screen" = 主题 pagePadding + 读者端 chrome 22，Android 标定；22px 页边距得 44）。读者端外层留白不由 CSS 控制。',
  },
  {
    name: 'screen',
    category: 'structure',
    summary: '全幅色块屏：整屏一色块，可上下出血，内部能嵌套任意组件（一屏一构图）。',
    example: `:::screen{tone="dark" eyebrow="CHAPTER 01" title="一屏一构图" subtitle="色块里的正文会自动换成看得清的字色"}
:::`,
    props: [
      { name: 'variant', type: 'solid | soft | outline | gradient', description: '色块形态：实底 / 浅底 / 描边 / 渐变', default: 'solid' },
      { name: 'tone', type: TONE_CHOICES, description: '配色', default: 'primary' },
      { name: 'bg', type: '颜色', description: '显式底色（给了就不继承主题字色，按亮度取黑或白）' },
      { name: 'fg', type: '颜色', description: '显式字色' },
      { name: 'pad', type: 'css 简写', description: '容器内边距（底色的边界）', default: '44px 26px' },
      { name: 'text-pad', type: 'css 简写', description: '内容内边距：**只**加在文字上（标题 / 副标题 / 正文段落），图片与嵌套组件不吃 —— 出血屏里靠它做到「图铺满、字不贴边」，不用再手算 hscroll{edge} 去抵消', default: '不加' },
      { name: 'min-height', type: 'css 长度', description: '最小高度（配合 valign=center 可做整屏构图）' },
      { name: 'fill', type: 'boolean | screen | svh', description: '一屏高度：输出 min-height:100vh + 100dvh，与 min-height 同时给时它生效（Android 已验：≈阅读区高度，见 §35.11）', default: 'false' },
      { name: 'aspect', type: '比例', description: '用比例算高度（如 9/16）；Android 已验能生效（§35.11）' },
      { name: 'skew', type: 'number', description: '斜切角度（deg）：skewX；Android 已验生效且不被裁 —— 四角会溢出原盒，别用在贴边块上（§35.13）' },
      { name: 'rotate', type: 'number', description: '旋转角度（deg）；代价同上' },
      { name: 'align', type: 'left | center | right', description: '水平对齐', default: 'left' },
      { name: 'valign', type: 'center | start', description: '垂直方向：居中 / 靠上', default: 'center' },
      { name: 'edge', type: 'boolean | screen | number', description: '是否左右出血到容器边缘（超过当前安全阀自动收敛并告警）', default: 'false' },
      { name: 'radius', type: 'css 长度', description: '圆角', default: '0' },
      { name: 'gap', type: 'css 长度', description: '下外边距（两屏相连时给 0）', default: '主题块间距' },
      { name: 'eyebrow', type: 'text', description: '眉标（小字、大字距）' },
      { name: 'title', type: 'text', description: '标题（单行）' },
      { name: 'subtitle', type: 'text', description: '副标题' },
      { name: 'title-size', type: 'css 长度', description: '标题字号', default: '26px' },
      { name: 'recolor', type: 'boolean', description: '是否把正文（含 Markdown 标题/段落）统一改成色块字色；嵌套组件子树不动', default: 'true' },
      { name: 'code-tone', type: 'inherit | keep', description: '行内 `code` 药丸的配色：inherit=给了显式 bg 时由 bg/fg 派生（底色/字色/描边一起换，对比度硬保证 ≥ 4.5:1）；keep=保持主题配色（0.8.2 及之前的行为）。没给显式 bg 时无论哪档都不动药丸', default: 'inherit' },
      { name: 'flush', type: 'boolean', description: '是否把内部裸图片铺平（清零主题加上的外边距/描边；:::image 组件不受影响）', default: 'true' },
    ],
    notes:
      '主题的元素样式会被 juice 内联到元素上，色块里的正文因此不会继承色块字色 —— recolor 在渲染后统一改写（嵌套组件自带配色，整棵子树跳过）。' +
      '行内 `code` 是自带底色的药丸，只改字色会留下「浅底深药丸」—— 所以给了显式 `bg` 时它的底色/描边也由 `bg`/`fg` 派生（`code-tone`）；' +
      '`pre` 代码块**不跟着走**（整块深底 + 语法字色是一对，语义上更像独立组件，见 docs/design/poster-layout.md §35.20）。',
  },
  {
    name: 'overlap',
    category: 'structure',
    summary: '纵向叠压：把本块向上收进，压住上一块（负 margin-top + z-index）。',
    example: `:::overlap{pull="auto"}
![压在上一张图上的图](https://example.com/next.jpg)
:::`,
    props: [
      { name: 'pull', type: 'auto | number', description: '向上收进多少：auto=一个块间距（正好抵掉上一块的下外边距，连图不再露白缝），数字=像素', default: '0（普通流式）' },
      { name: 'edge', type: 'boolean | screen | number', description: '横向出血：与 :::bleed 同一套算法（true=贴正文内框 / screen=贴屏幕边 / 数字=像素，超上限自动收敛并告警）—— 压在全幅图上的卡片不用再套一层 screen 才能贴边', default: 'false' },
      { name: 'z', type: 'number', description: 'z-index（要压住的是**前一**块时才需要，后块本来画在上面）' },
      { name: 'gap', type: 'css 长度', description: '本块下外边距', default: '0' },
      { name: 'bg', type: '颜色', description: '底色（压在图上的卡片用它）' },
      { name: 'fg', type: '颜色', description: '字色（给了就把正文统一改成这个色；嵌套组件不动）' },
      { name: 'recolor', type: 'boolean', description: '是否按 fg 改写正文色', default: '有 fg 时 true' },
      { name: 'code-tone', type: 'inherit | keep', description: '行内 `code` 药丸是否跟随本块配色（同 :::screen；只在本块给了显式 bg 时生效）', default: 'inherit' },
      { name: 'flush', type: 'boolean', description: '是否把内部裸图片铺平（清零主题加上的外边距/描边；:::image 组件不受影响）', default: 'true' },
      { name: 'pad', type: 'css 简写', description: '内边距' },
      { name: 'radius', type: 'css 长度', description: '圆角', default: '0' },
    ],
  },
  {
    name: 'card',
    category: 'structure',
    summary: '卡片容器：标题 + 正文，可设图标、配色与样式变体。',
    example: `:::card{title="核心结论" tone="primary" icon="📌"}
正文支持完整 Markdown，包括 **加粗**、列表、图片。
:::`,
    props: [
      { name: 'title', type: 'text', description: '卡片标题（也可直接写在 :::card 后）' },
      { name: 'tone', type: TONE_CHOICES, description: '配色', default: 'primary' },
      { name: 'icon', type: 'emoji/文字', description: '标题前图标，缺省用色块' },
      { name: 'variant', type: 'soft | plain | raised', description: '视觉变体', default: 'soft' },
      { name: 'footer', type: 'text', description: '底部备注' },
    ],
  },
  {
    name: 'timeline',
    category: 'structure',
    summary: '时间线：每行写「时间 | 内容」。',
    example: `:::timeline{title="项目历程"}
- 2023 | 项目启动
- 2024-03 | 首版上线
- 2025 | 组件库发布
:::`,
    props: [
      { name: 'title', type: 'text', description: '时间线标题' },
      { name: 'tone', type: TONE_CHOICES, description: '节点配色', default: 'primary' },
    ],
  },
  {
    name: 'steps',
    category: 'structure',
    summary: '步骤条：每行写「标题 | 说明」，纵向或横向。',
    example: `:::steps{layout="vertical"}
1. 注册账号 | 用手机号完成注册
2. 配置主题 | 选择或让 AI 生成主题
3. 发布草稿 | 一键写入公众号草稿箱
:::`,
    props: [
      { name: 'layout', type: 'vertical | horizontal', description: '排布方向', default: 'vertical' },
      { name: 'tone', type: TONE_CHOICES, description: '序号配色', default: 'primary' },
    ],
  },
  {
    name: 'compare',
    category: 'structure',
    summary: '左右对比：把两列表格渲染成两栏卡片。',
    example: `:::compare{layout="stack"}
| 旧方案 | 新方案 |
| --- | --- |
| 手动调格式 | AI 自动排版 |
| 样式单调 | 组件丰富 |
:::`,
    props: [
      { name: 'layout', type: 'stack | side', description: '上下堆叠 / 左右并排', default: 'stack' },
      { name: 'left-tone', type: TONE_CHOICES, description: '左栏配色', default: 'neutral' },
      { name: 'right-tone', type: TONE_CHOICES, description: '右栏配色', default: 'primary' },
    ],
  },
  {
    name: 'quote',
    category: 'structure',
    summary: '引用：大引号 + 正文 + 落款（无外框、无底色 —— 与 card 的「有边界容器」、callout 的「左侧注条」形状分开）。',
    example: `:::quote{author="鲁迅" source="《热风》"}
愿中国青年都摆脱冷气，只是向上走。
:::`,
    props: [
      { name: 'author', type: 'text', description: '作者' },
      { name: 'source', type: 'text', description: '出处' },
      { name: 'tone', type: TONE_CHOICES, description: '配色', default: 'primary' },
    ],
  },
  {
    name: 'toc',
    category: 'structure',
    summary: '自动目录：根据文章二三级标题生成编号目录。',
    example: `:::toc{title="本文目录" max-level="2"}
:::`,
    props: [
      { name: 'title', type: 'text', description: '目录标题', default: '目录' },
      { name: 'max-level', type: '2 | 3', description: '收录到几级标题', default: '2' },
    ],
    notes: '微信会拒绝 href="#…"（draft/add 直接报 45166），因此目录不含跳转链接，只做视觉编号。',
    // toc 读的是全文标题，示例本体是空的；预览时补一小段带标题的文章，否则预览一片空白
    previewPrefix: '## 第一章 · 起点\n\n正文示例。\n\n### 1.1 小节\n\n正文示例。\n\n## 第二章 · 终点\n\n正文示例。\n\n',
  },

  {
    name: 'split',
    category: 'structure',
    summary: '拼贴容器：把直接子块排成一行（默认无缝隙），子块用 :::col 定权重。',
    example: `::::split{gap="0" align="stretch"}
:::col{span="6"}
![左图](https://example.com/left.jpg)
:::
:::col{span="4"}
右侧文字或图
:::
::::`,
    props: [
      { name: 'gap', type: 'css 长度', description: '列间距', default: '0' },
      { name: 'align', type: 'stretch | center | start | end', description: '纵向对齐', default: 'stretch' },
      { name: 'dir', type: 'row | column', description: '横向并排 / 纵向堆叠', default: 'row' },
      { name: 'wrap', type: 'boolean', description: '是否换行', default: 'false' },
      { name: 'edge', type: 'boolean | screen | number', description: '容器本身是否左右出血（超过当前安全阀自动收敛并告警）', default: 'false' },
    ],
    notes: '比例写在列上（:::col{span}），不在容器上 —— 容器不需要知道有几列、谁占多少。',
  },
  {
    name: 'col',
    category: 'structure',
    summary: '拼贴里的一列：span 权重 + 可选向左重叠。',
    example: `:::col{span="6" pad="12px" bg="#f4f6f8"}
一列的内容（放进 :::split 里才会并排）
:::`,
    props: [
      { name: 'span', type: 'number', description: '宽度权重（6+4 = 60%/40%）', default: '1' },
      { name: 'pull', type: 'number', description: '向左压进前一列多少像素（重叠）' },
      { name: 'z', type: 'number', description: 'z-index（决定重叠时谁在上面）' },
      { name: 'pad', type: 'css 简写', description: '内边距' },
      { name: 'bg', type: '颜色', description: '底色' },
      { name: 'fg', type: '颜色', description: '字色（给了就把正文统一改成这个色；嵌套组件不动）' },
      { name: 'recolor', type: 'boolean', description: '是否按 fg 改写正文色', default: '有 fg 时 true' },
      { name: 'code-tone', type: 'inherit | keep', description: '行内 `code` 药丸是否跟随本列配色（同 :::screen；只在本列给了显式 bg 时生效）', default: 'inherit' },
      { name: 'flush', type: 'boolean', description: '是否把内部裸图片铺平（清零主题加上的外边距/描边；:::image 组件不受影响）', default: 'true' },
      { name: 'radius', type: 'css 长度', description: '圆角' },
      { name: 'align', type: 'left | center | right', description: '文字水平对齐' },
      { name: 'valign', type: 'center | end', description: '内容纵向对齐' },
    ],
    notes: '不在 :::split 里时它就是普通块（flex 声明对非 flex 项无效），可以随便套。',
  },
  {
    name: 'vtext',
    category: 'structure',
    summary: '竖排文字：字从上往下、行从右往左（writing-mode: vertical-rl），适合做竖排标题／书脊名。',
    example: `:::vtext{size="30px" height="240px" align="center" tone="dark"}
一行竖着的标题
:::`,
    props: [
      { name: 'size', type: 'css 长度', description: '字号', default: '28px' },
      { name: 'height', type: 'css 长度', description: '一列能排多长（不给就按父级无限长）', default: '220px' },
      { name: 'weight', type: 'number', description: '字重', default: '700' },
      { name: 'tracking', type: 'css 长度', description: '字间距（竖排里是「列距」）', default: '4px' },
      { name: 'tone', type: TONE_CHOICES, description: '字色来源', default: 'primary' },
      { name: 'fg', type: '颜色', description: '直接指定字色（优先于 tone）' },
      { name: 'bg', type: '颜色', description: '底色' },
      { name: 'pad', type: 'css 简写', description: '内边距' },
      { name: 'radius', type: 'css 长度', description: '圆角' },
      { name: 'align', type: 'left | center | right', description: '块在父级里的水平位置', default: 'left' },
      { name: 'gap', type: 'css 长度', description: '下外边距', default: '主题块间距' },
      { name: 'text', type: 'text', description: '文字（不给就用正文；只取纯文本，块级元素会把列拆散）' },
    ],
    notes:
      '**平台：Android（小米 HyperOS / XWeb）微信实测可用；iOS 未验，两端差异未知**（docs/design/poster-layout.md §35.13）。' +
      '只靠 `writing-mode: vertical-rl` 一条：中文默认直立，不需要 `text-orientation`（该属性在微信白名单里未验）。' +
      '英文/数字会被旋转 90°，写标题用中文。',
  },
  {
    name: 'fold',
    category: 'structure',
    summary: '竖向折叠：给一个固定高度，超出的内容在框内上滑阅览，底边渐隐提示「还有内容」（长主创名单 / 演员简介的高频手法）。',
    example: `:::fold{height="200px" hint="向上滑动查看"}
### 主创名单

- 导演｜某某某
- 编剧｜某某某
- 摄影｜某某某

……一直排到十行以上，超出 200px 的部分就会折叠起来。
:::`,
    props: [
      { name: 'height', type: 'css 长度', description: '折叠高度（如 200 / 200px / 40vh）；**不给就不折叠**，正常流式展开、不输出任何 overflow', default: '不折叠' },
      { name: 'fade', type: 'css 长度', description: '底边渐隐高度；fade=false 关掉（关掉后读者看不出还有内容）', default: '56px' },
      { name: 'fade-color', type: '颜色', description: '渐隐到的颜色，应该等于周围底色（给了 bg 就默认跟 bg）', default: '白色 / bg' },
      { name: 'hint', type: 'text', description: '提示文案；hint=false 关掉', default: '向上滑动查看' },
      { name: 'hint-color', type: '颜色', description: '提示文案颜色（深色块里要传）', default: '主题弱文本色' },
      { name: 'bg', type: '颜色', description: '折叠块自己的底色（渐隐色会跟着它走）' },
      { name: 'gap', type: 'css 长度', description: '容器下外边距', default: '主题块间距' },
    ],
    notes:
      '`<details>` 在微信端不可用（被剥到只剩 `<summary>`），所以折叠的真实做法是 **固定高度 + overflow-y:auto + 底边渐隐**。' +
      '滚动容器与 `:::hscroll` v2 同构（inline-block + width:100% + vertical-align:top），overflow-x/y 必须成对给；' +
      '**滚动容器上不要加 border-radius**（会把内容按圆角裁掉，想要圆角就套一层 `:::bleed{radius}`）。' +
      '渐隐层是兄弟层 + 负 margin-top + transform:translateZ(0)，不用 position。' +
      '**平台：Android 已验**（小米 HyperOS / 微信 Android 客户端，单机单次）：手指在框内能上滑到底、底部渐隐层没拦住触摸；iOS 未验（docs/design/poster-layout.md §35.17）。' +
      '里面可以再放 `:::hscroll`（结构允许：两层轴不同、本地几何互不干扰），但真机手势落点未验；`hscroll{edge}` 会被本容器的 overflow-x:hidden 裁掉（§35.17）。',
  },
  {
    name: 'hero',
    category: 'structure',
    summary: '图上叠字：图片做底、文字按正常流排在它上面（background-image + padding/flex 定位，不用 position），自带压暗层。',
    example: `:::hero{image="https://example.com/photo.jpg" height="420px" align="end" scrim="0.5"}
### 标题压在图上下半部

副标题也在这里，文字是可搜可改的真文本。
:::`,
    props: [
      { name: 'image', type: 'url', description: '背景图地址（发布时自动搬到素材库；外链不搬 = 读者端整块白）' },
      { name: 'height', type: 'css 长度', description: '最小高度（输出 min-height：文字多了宁可整块变高，也不把文字裁掉）' },
      { name: 'aspect', type: '比例', description: '用比例算高度（如 16/9、4/5）；与 height 同时给时两个都生效' },
      { name: 'align', type: 'start | center | end', description: '文字块的垂直位置：顶部 / 居中 / 底部（用 flex 对齐，不用 position）', default: 'end' },
      { name: 'scrim', type: 'number', description: '压暗强度 0~1（linear-gradient 压在图上面）；scrim=0 就不出压暗层，字可能看不清', default: '0.45' },
      { name: 'fg', type: '颜色', description: '字色（默认有图=白、无图=按底色取黑白）' },
      { name: 'tone', type: TONE_CHOICES, description: '无图时的底色来源（退化成纯色块屏）', default: 'dark' },
      { name: 'bg', type: '颜色', description: '显式底色（兼作图的兜底色）' },
      { name: 'board', type: 'boolean | start | center | end', description: '实底文字板：正文变成一条贴满块宽的**不透明色带**（底色 + 内边距，左右/贴边那一侧用负外边距抵消 pad），封图自带字时不会再两层字打架；写 true 位置跟 align，写 start/center/end 则覆盖文字位置。不给 = 以前的行为', default: 'false' },
      { name: 'board-bg', type: '颜色', description: '文字板底色', default: '块的底色（bg / tone）' },
      { name: 'board-fg', type: '颜色', description: '文字板字色', default: 'fg，否则按板底色取黑白' },
      { name: 'board-pad', type: 'css 简写', description: '文字板内边距', default: '同 pad' },
      { name: 'bg-position', type: 'css 关键字', description: '背景图铺放位置（center / top / 50% 20%）：aspect 只能整体裁，取不到「只露图的上半幅」', default: 'center' },
      { name: 'pad', type: 'css 简写', description: '内边距（文字的边距也靠它，不用 position）', default: '28px 24px' },
      { name: 'radius', type: 'css 长度', description: '圆角（给了才开裁切）' },
      { name: 'edge', type: 'boolean | screen | number', description: '是否左右出血到容器边缘（同 :::bleed）', default: 'false' },
      { name: 'recolor', type: 'boolean', description: '是否把正文统一改成 fg 字色；嵌套组件子树不动', default: 'true' },
      { name: 'flush', type: 'boolean', description: '是否把内部裸图片铺平（清零主题加上的外边距/描边）', default: 'true' },
      { name: 'gap', type: 'css 长度', description: '容器下外边距', default: '主题块间距' },
    ],
    notes:
      '`position` 被草稿 API 整条过滤，所以「字压图上」不是定位，而是 **background-image + background-size:cover 的容器 + 普通子节点**：文字仍可搜、可选中、可改。' +
      '压暗层是多层背景的第一层 —— CSS 里**第一层画在最上面**，把 url 写在前头等于把压暗层藏到图后面（v5 probe 两种层序并排验过）。' +
      '缺图时退化成纯色块屏（同 `:::screen`），不留空白。' +
      '背景图 URL 由 publisher 的 relocate 一并搬运（它既改 `<img src>` 也改 `background-image:url(...)`）；搬不到就是整块不显示。' +
      '`board` 是 **v6 新增**：正文本身就是那条色带（底色 + 内边距 + 用等值负外边距抵消 pad），文字仍在普通流里、不用 position；' +
      '`bg-position` 同理（只收 CSS 关键字，含引号或分号会让微信整条 style 被清空，所以写了就直接忽略并告警）。' +
      '**平台：Android 已验**（单机单次，小米 HyperOS / 微信 Android 客户端）：白字压在图上看得清、压暗层正常显示；iOS 未验（§35.17）。' +
      '`board` / `bg-position` 两个新参数**未上真机**（Android / iOS 都未验，只验了本地几何与属性存活）。',
  },

  // ---------------- 装饰 ----------------
  {
    name: 'divider',
    category: 'decor',
    summary: '分割线：直线 / 圆点 / 波浪 / 渐变 / 带文字。',
    example: `:::divider{style="wave" tone="primary"}
:::`,
    props: [
      { name: 'style', type: 'line | dot | wave | gradient', description: '样式', default: 'line' },
      { name: 'text', type: 'text', description: '居中文字（有文字时渲染为左右夹线）' },
      { name: 'tone', type: TONE_CHOICES, description: '配色', default: 'primary' },
    ],
  },
  {
    name: 'section-title',
    category: 'decor',
    summary: '章节标题：大号序号 + 标题 + 渐变下划线 + 副标题。',
    example: `:::section-title{index="01" title="为什么要做组件库" subtitle="WHY COMPONENTS" align="left"}
:::`,
    props: [
      { name: 'index', type: 'text', description: '序号，如 01' },
      { name: 'title', type: 'text', description: '标题' },
      { name: 'subtitle', type: 'text', description: '副标题' },
      { name: 'align', type: 'left | center', description: '对齐', default: 'left' },
      { name: 'tone', type: TONE_CHOICES, description: '配色', default: 'primary' },
    ],
  },
  {
    name: 'badge',
    category: 'decor',
    summary: '标签 / 徽章，可实心或描边。',
    example: `:::badge{text="新功能" tone="success"}
:::`,
    props: [
      { name: 'text', type: 'text', description: '标签文字' },
      { name: 'tone', type: TONE_CHOICES, description: '配色', default: 'primary' },
      { name: 'outline', type: 'boolean', description: '描边样式', default: 'false' },
      { name: 'block', type: 'boolean', description: '独占一行', default: 'false' },
    ],
  },
  {
    name: 'callout',
    category: 'decor',
    summary: '提示框，兼容旧写法 :::warning / :::tip / :::info 等。',
    example: `:::callout{type="warning" title="注意"}
正文会继续按 Markdown 渲染。
:::`,
    props: [
      { name: 'type', type: 'info | tip | important | warning | danger | success | note', description: '类型', default: 'info' },
      { name: 'title', type: 'text', description: '标题' },
      { name: 'icon', type: 'emoji/文字', description: '自定义图标' },
    ],
  },
  {
    name: 'background',
    category: 'decor',
    summary: '局部背景块：柔和底色 / 渐变 / 实色 / 描边。',
    example: `:::background{tone="primary" variant="gradient"}
被背景包住的正文。
:::`,
    props: [
      { name: 'tone', type: TONE_CHOICES, description: '配色', default: 'primary' },
      { name: 'variant', type: 'soft | gradient | solid | outline', description: '背景样式', default: 'soft' },
      { name: 'padding', type: 'css 长度', description: '内边距', default: '14px 16px' },
    ],
  },
  {
    name: 'canvas',
    category: 'decor',
    summary: '整篇画布：给全文套一层带纹理/渐变的背景。',
    example: `::::canvas{tone="paper" padding="18px"}
# 文章标题

全文内容写在这里。

:::card{title="注意"}
组件可以嵌套在画布内。
:::
::::`,
    props: [
      { name: 'tone', type: 'paper | grid | dots | lines | diagonal | gradient', description: '背景样式', default: 'paper' },
      { name: 'bg', type: 'css 颜色', description: '自定义底色（会覆盖 tone）' },
      { name: 'padding', type: 'css 长度', description: '内边距', default: '16px' },
    ],
    notes: '纹理使用 CSS repeating-linear-gradient / radial-gradient 实现，不依赖外部图片。',
  },
  {
    name: 'draw',
    category: 'decor',
    summary: '描边动画：下划线 / 波浪 / 对勾 / 圆圈，进入文章后自动绘制。',
    example: `:::draw{shape="underline" tone="primary" text="重点在这里"}
:::`,
    props: [
      { name: 'shape', type: 'underline | wave | check | circle', description: '图形', default: 'underline' },
      { name: 'duration', type: 'css 时间', description: '动画时长', default: '1.6s' },
      { name: 'loop', type: 'boolean', description: '是否循环播放', default: 'false' },
      { name: 'text', type: 'text', description: '图形下方说明' },
      { name: 'tone', type: TONE_CHOICES, description: '配色', default: 'primary' },
    ],
  },

  // ---------------- 交互 ----------------
  {
    name: 'reveal',
    category: 'interactive',
    summary: '点击展开：点一下显示答案（SVG + SMIL，微信端真实可点）。',
    example: `:::reveal{label="点击查看答案" tone="primary"}
这里的文字会在点击后淡入显示。
:::`,
    props: [
      { name: 'label', type: 'text', description: '按钮文字', default: '点击查看答案' },
      { name: 'answer', type: 'text', description: '答案文字（缺省取组件正文）' },
      { name: 'font-size', type: 'number', description: '答案字号', default: '14' },
      { name: 'tone', type: TONE_CHOICES, description: '配色', default: 'primary' },
    ],
    notes: '单向展开（SMIL 无状态，无法再次点击收起）；内容为纯文本，自动按宽度折行。',
  },
  {
    name: 'progress',
    category: 'interactive',
    summary: '进度条：进入文章后从 0 生长到指定百分比。',
    // 旧示例带了 tone="primary"，而 progress **没有** tone 参数（未知参数诊断会直接报它，
    // 编辑器面板插入的也是这条示例）—— 顺手改掉，不是新增能力。
    example: `:::progress{value="72" label="完成度"}
:::`,
    props: [
      { name: 'value', type: '0-100', description: '百分比' },
      { name: 'label', type: 'text', description: '左侧标签' },
      { name: 'height', type: 'number', description: '条高（viewBox 单位）', default: '10' },
      { name: 'show-value', type: 'boolean', description: '是否显示百分比数字', default: 'true' },
      { name: 'duration', type: 'css 时间', description: '动画时长', default: '1.4s' },
    ],
  },
  {
    name: 'pulse',
    category: 'interactive',
    summary: '呼吸强调：闪烁圆点 + 文字，用于限时/重点提示。',
    example: `:::pulse{text="限时福利，仅剩 3 天" tone="danger"}
:::`,
    props: [
      { name: 'text', type: 'text', description: '文字' },
      { name: 'tone', type: TONE_CHOICES, description: '配色', default: 'danger' },
      { name: 'dot', type: 'boolean', description: '是否显示呼吸圆点', default: 'true' },
    ],
  },

  // ---------------- 文章级 ----------------
  {
    name: 'cover',
    category: 'article',
    summary: '封面头图：大标题 + 副标题 + 作者日期，可配背景图。',
    example: `:::cover{title="组件库上线了" subtitle="RICH COMPONENTS" author="stylewx" date="2025-09" image="https://example.com/cover.jpg"}
:::`,
    props: [
      { name: 'title', type: 'text', description: '主标题' },
      { name: 'subtitle', type: 'text', description: '副标题' },
      { name: 'author', type: 'text', description: '作者' },
      { name: 'date', type: 'text', description: '日期' },
      { name: 'image', type: 'url', description: '背景图（缺省用主题渐变）' },
      { name: 'height', type: 'number', description: '高度（viewBox 单位）', default: '220' },
      { name: 'tone', type: TONE_CHOICES, description: '无背景图时的配色', default: 'primary' },
    ],
  },
  {
    name: 'end-card',
    category: 'article',
    summary: '结尾卡片：感谢阅读 / 下期预告 / 关注引导。',
    example: `:::end-card{title="感谢阅读" footer="stylewx · 让排版自动化"}
如果这篇对你有帮助，欢迎**转发**给同事。
:::`,
    props: [
      { name: 'title', type: 'text', description: '标题', default: '感谢阅读' },
      { name: 'text', type: 'text', description: '正文（缺省取组件正文）' },
      { name: 'footer', type: 'text', description: '底部小字' },
      { name: 'tone', type: TONE_CHOICES, description: '配色', default: 'primary' },
    ],
  },
  {
    name: 'mermaid',
    category: 'article',
    summary: 'Mermaid 图：流程图 / 时序图 / 类图 / 甘特图 / 思维导图 / 饼图 / 状态图 / ER 图 / 时间线 / 用户旅程，渲染为图片发布。',
    example: `:::mermaid{caption="发布流程"}
graph TD
  A[写文章] --> B{AI 排版}
  B --> C[渲染预览]
  C --> D[发布草稿箱]
:::`,
    props: [
      { name: 'caption', type: 'text', description: '图注（可省略）' },
    ],
    notes: '正文就是 Mermaid 源码（与 mermaid.live 同语法）。渲染发生在服务端：Chromium 里跑官方 mermaid 出 PNG，发布时同其它图片一起搬运到微信素材库 —— SVG 原样发到微信会因 id 被剥离而裂图，所以这里必须走图片。',
  },
]

/** 按名称查组件规格。 */
export function getComponentSpec(name: string): ComponentSpec | undefined {
  return COMPONENT_CATALOG.find((c) => c.name === name)
}

/** 生成给 LLM 看的组件速查表（Markdown）。 */
export function catalogToMarkdown(categories?: ComponentCategory[]): string {
  const list = categories?.length ? COMPONENT_CATALOG.filter((c) => categories.includes(c.category)) : COMPONENT_CATALOG
  const lines: string[] = []
  for (const category of Object.keys(CATEGORY_LABELS) as ComponentCategory[]) {
    const items = list.filter((c) => c.category === category)
    if (items.length === 0) continue
    lines.push(`### ${CATEGORY_LABELS[category]}`)
    for (const item of items) {
      const slots = slotsForComponent(item.name).filter((x) => x !== 'root' && x !== '*')
      lines.push(`- \`:::${item.name}\` — ${item.summary}${slots.length ? `（可定制部位：root / * / ${slots.join(' / ')}）` : '（可定制：root / *）'}`)
      lines.push('```')
      lines.push(item.example)
      lines.push('```')
    }
  }
  return lines.join('\n')
}

/**
 * 各组件支持的样式覆盖寻址键（主题 `components.<组件名>.<部位>`）。
 *
 * - `root` 组件最外层；`*` 组件内所有元素（这两个所有组件都有）
 * - 其余是语义部位，由渲染器用 `data-swx-slot` 标记
 *
 * 未登记的组件只支持 `root` 与 `*`。该表由 `components.test.ts` 逐项自校验：
 * 声明的每个部位都必须能被覆盖真实命中，防止登记表与实现漂移。
 */
export const COMPONENT_SLOTS: Record<string, string[]> = {
  card: ['root', '*', 'title', 'titleIcon', 'body', 'footer'],
  callout: ['root', '*', 'title', 'body'],
  quote: ['root', '*', 'text', 'author'],
  'section-title': ['root', '*', 'index', 'title', 'underline', 'subtitle'],
  image: ['root', '*', 'img', 'caption'],
  'end-card': ['root', '*', 'title', 'text', 'footer'],
  follow: ['root', '*', 'title', 'text', 'footer'],
  // 版式原语（§35）
  bleed: ['root', '*', 'body'],
  screen: ['root', '*', 'eyebrow', 'title', 'subtitle', 'body'],
  overlap: ['root', '*', 'body'],
  split: ['root', '*', 'body'],
  col: ['root', '*', 'body'],
  hscroll: ['root', '*', 'body', 'hint'],
  vtext: ['root', '*', 'body'],
  fold: ['root', '*', 'body', 'hint'],
  hero: ['root', '*', 'body'],
}

/** 取某组件支持的寻址键；未登记则返回通用的 root / *。 */
export function slotsForComponent(name: string): string[] {
  return COMPONENT_SLOTS[name] ?? ['root', '*']
}

// 把槽位挂到目录条目上（list_components 直接返回，agent 不用猜）
for (const spec of COMPONENT_CATALOG) {
  spec.slots = slotsForComponent(spec.name)
}
