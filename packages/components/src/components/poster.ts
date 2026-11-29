/**
 * 版式原语：bleed / screen / overlap / split / col（docs/DESIGN.md §35）。
 *
 * 为什么需要它们：既有 26 个组件全是「文字流里的块」——每个都自带左右内边距与上下外边距，
 * 于是整篇永远是「一列带留白的段落」。海报式版面要的不是新字体，而是三件确定性的手法：
 *
 * ① 去掉容器的左右内边距 + 内部 `width:100%` → 横向铺满（`bleed`）；
 * ② **负外边距** → 纵向叠压、块压块（`overlap`）；
 * ③ `flex` + 逐列权重 → 左右拼贴（`split` + `col`）。
 *
 * 一律不用 `position`：微信草稿 API 实测会把它整条过滤（见 `theme/src/css-whitelist.ts` 的 BANNED）。
 * 这是**实测结论**，不是保守估计：`apps/mcp-server/scripts/probe-wechat-poster-css.mjs` 逐属性核对过。
 *
 * 另一个硬约束：主题的元素级样式会被 juice **内联到元素上**（`p { color: … }` → `<p style="color:…">`），
 * 所以色块里的 Markdown 正文不会继承色块的字色。`screen` 因此在渲染后统一改写正文的字色
 * （嵌套组件子树跳过，它们自带配色）—— 否则深色块里的正文必然是一片糊。
 */
import { boolProp, css, escapeHtml, numProp, prop } from '../style.js'
import type { StyleMap } from '../style.js'
import { contrastText, darken } from '../color.js'
import { resolveTone } from '../palette.js'
import { unified } from 'unified'
import rehypeParse from 'rehype-parse'
import rehypeStringify from 'rehype-stringify'
import type { ComponentNode, ComponentPalette, RenderContext } from '../types.js'

interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

// ---------------------------------------------------------------- 尺寸解析

/** `24px` / `24` / `-20` → 24 / 24 / -20。其它单位（em / % / calc）返回 undefined —— 不猜。 */
function pxOf(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const m = /^(-?\d+(?:\.\d+)?)(?:px)?$/.exec(raw.trim())
  if (!m) return undefined
  const n = Number(m[1])
  return Number.isFinite(n) ? n : undefined
}

/** 取 `24px 28px` 这类 box shorthand 的**左右**内边距（px）。有非 px 单位就返回 undefined。 */
function horizontalPadding(shorthand: string | undefined): number | undefined {
  if (!shorthand) return undefined
  const parts = shorthand.trim().split(/\s+/)
  const nums: number[] = []
  for (const part of parts) {
    const n = pxOf(part)
    if (n === undefined) return undefined
    nums.push(n)
  }
  if (nums.length === 0 || nums.length > 4) return undefined
  if (nums.length === 1) return nums[0] as number
  if (nums.length === 2) return nums[1] as number
  if (nums.length === 3) return nums[1] as number
  return nums[3] as number
}

/**
 * `edge` 参数 → 左右出血量（px）。
 *
 * - 缺省 / `false` / `0`：不出血，行为与普通流式块一致（这是默认值，破坏面为零）。
 * - `true` / `auto`：按主题声明的页边距出血，即贴到正文内框的边上。
 * - 数字（`28` / `28px`）：显式指定。用 `:::canvas` 接管了页边距时主题的 pagePadding
 *   不在根节点上，自动值取不到，必须显式给。
 *
 * 只能贴到**我们自己的容器**的边。微信读者端外层还有它自己的留白，那部分改不动。
 */
function bleedInset(raw: string | undefined, palette: ComponentPalette): number {
  if (!raw) return 0
  const v = raw.trim().toLowerCase()
  if (v === 'false' || v === 'none' || v === '0') return 0
  if (v === 'true' || v === 'auto') return horizontalPadding(palette.pagePadding) ?? 0
  const n = pxOf(v)
  return n === undefined ? 0 : Math.abs(n)
}

/**
 * `pull` 参数 → 向上收进多少 px（返回正数，由调用方写成负外边距）。
 *
 * - 缺省 / `none`：0，普通流式（默认值）。
 * - `auto` / `true`：一个标准块间距（`spacing.block`）—— 正好抵掉上一块的下外边距，
 *   两张连图之间不再露白缝。
 * - 数字：显式值。
 */
function pullAmount(raw: string | undefined, palette: ComponentPalette): number {
  const v = (raw ?? '').trim().toLowerCase()
  if (!v || v === 'none' || v === 'false' || v === '0') return 0
  if (v === 'auto' || v === 'true') return pxOf(palette.blockGap) ?? 16
  return Math.abs(pxOf(v) ?? 0)
}

// ---------------------------------------------------------------- 正文换色

/** 这些元素不吃 `screen` 的统一字色：代码块/图片/分隔线有自己的配色方案。 */
const RECOLOR_SKIP = new Set(['pre', 'code', 'img', 'svg', 'video', 'iframe', 'hr'])

/** 把若干声明写进元素的行内样式（同名属性覆盖，其余保留）。 */
function mergeDeclarations(node: HastNode, declarations: Record<string, string>): void {
  const props = (node.properties ??= {})
  const style = typeof props['style'] === 'string' ? props['style'] : ''
  const kept: string[] = []
  for (const segment of style.split(';')) {
    const trimmed = segment.trim()
    if (!trimmed) continue
    const colon = trimmed.indexOf(':')
    if (colon <= 0) continue
    const key = trimmed.slice(0, colon).trim().toLowerCase()
    if (key in declarations) continue
    kept.push(trimmed)
  }
  for (const [key, value] of Object.entries(declarations)) kept.push(`${key}:${value}`)
  props['style'] = kept.join(';')
}

function setColorDeclaration(node: HastNode, color: string): void {
  mergeDeclarations(node, { color })
}

/**
 * 把一段已渲染的正文统一改成 `color` 字色。
 *
 * 为什么必须改写而不是「让子元素继承」：主题的 `p {}` / `li {}` 规则被 juice 内联成
 * `<p style="color:#36322f">`，子元素自带声明，继承永远输。色块要能塞 Markdown 正文，
 * 只能在渲染后改它。嵌套组件的子树整棵跳过 —— `:::card` 之类的浅底盒子自带配色，
 * 涂成白字就变成「白底白字」。
 */
function recolorText(html: string, color: string): string {
  if (!html.trim()) return html
  const processor = unified().use(rehypeParse, { fragment: true }).use(rehypeStringify)
  const tree = processor.parse(html) as unknown as HastNode

  const walk = (node: HastNode, depth: number): void => {
    if (node.type !== 'element') {
      for (const child of node.children ?? []) walk(child, depth)
      return
    }
    if (node.properties && 'dataSwx' in node.properties) return
    if (!RECOLOR_SKIP.has((node.tagName ?? '').toLowerCase())) setColorDeclaration(node, color)
    for (const child of node.children ?? []) walk(child, depth + 1)
  }

  for (const child of tree.children ?? []) walk(child, 0)
  return String(processor.stringify(tree as never))
}

/** 版式容器（色块 / 列 / 叠压块 / 全幅块）里放正文时的统一处理。 */
interface BodyOptions {
  /** 正文容器的行内样式。 */
  style?: StyleMap
  /** 统一字色；不给就不改。 */
  fg?: string
  /** 是否按 fg 改写正文色（默认 true，仅当给了 fg 才生效）。 */
  recolor?: boolean
  /** 是否把裸图片铺平（见 flushImages）。 */
  flush?: boolean
}

/**
 * 渲染一个版面容器的正文：**铺平图片** → **统一字色** → 包正文容器。
 *
 * 为什么这两步不能省：主题的元素样式被 juice **内联**在元素上
 * （`p { color }` → `<p style="color:…">`、`img { margin }` → `<img style="margin:…">`），
 * 继承和父级样式都输给元素自己的声明 —— 于是深色块上会「白底白字」，
 * 全幅图会带上一圈 40px 白边。
 */
function layoutBody(node: ComponentNode, ctx: RenderContext, options: BodyOptions = {}): string {
  const raw = ctx.renderChildren(node)
  if (!raw.trim()) return ''
  const flushed = options.flush ? flushImages(raw) : raw
  const fg = options.fg ?? ''
  const body = fg && options.recolor !== false ? recolorText(flushed, fg) : flushed
  return `<section data-swx-body="1"${ctx.slot('body')} style="${css(options.style ?? {})}">${body}</section>`
}

/** 只包一张图片的块级容器（`<p>`、`<figure>` 等）：它们的上下外边距也要清零。 */
const IMAGE_WRAPPERS = new Set(['p', 'figure', 'span', 'section', 'div'])

/**
 * 清零图片及其包层的外边距 / 描边 / 圆角。
 *
 * 为什么必须这一步：主题的 `img {}` 会被 juice 内联到**每一张** `<img>` 上（包括
 * `margin: 40px auto`、`border: 3px solid` 这种），组件自己的行内样式盖不住它。
 * 不清理的话，版面格里会得到一张带 40px 白边的带框小图 —— 那叫文章配图，不叫版面。
 * 只对裸图片生效：嵌套组件（含 `:::image`）有自己的参数，整棵子树跳过。
 */
function flushImages(html: string): string {
  if (!html.trim()) return html
  const processor = unified().use(rehypeParse, { fragment: true }).use(rehypeStringify)
  const tree = processor.parse(html) as unknown as HastNode

  const walk = (node: HastNode): void => {
    if (node.type !== 'element') {
      for (const child of node.children ?? []) walk(child)
      return
    }
    // 嵌套组件自己的排版（例如卡片里的图）不属本组件的活儿。
    if (node.properties && 'dataSwx' in node.properties) return
    const tag = (node.tagName ?? '').toLowerCase()
    const elements = (node.children ?? []).filter((child) => child.type === 'element')
    const onlyImage = elements.length === 1 && (elements[0] as HastNode).tagName?.toLowerCase() === 'img'
    if (tag === 'img') {
      mergeDeclarations(node, {
        margin: '0',
        border: 'none',
        'border-radius': '0',
        padding: '0',
        display: 'block',
        width: '100%',
        'max-width': '100%',
      })
    } else if (IMAGE_WRAPPERS.has(tag) && onlyImage) {
      mergeDeclarations(node, { margin: '0', padding: '0', border: 'none', 'border-radius': '0', 'line-height': '0' })
    }
    for (const child of node.children ?? []) walk(child)
  }

  for (const child of tree.children ?? []) walk(child)
  return String(processor.stringify(tree as never))
}

// ---------------------------------------------------------------- bleed

/**
 * 全幅块：去掉左右内边距，让内部的图片/色块 `width:100%` 铺满。
 *
 * 它就是「整幅图屏」的地基 —— 单张图不套它只能铺到正文内框，加上 `edge` 才贴边。
 */
function renderBleed(node: ComponentNode, ctx: RenderContext): string {
  const p = node.props
  const palette = ctx.palette
  const inset = bleedInset(prop(p, 'edge'), palette)
  const pad = prop(p, 'pad', '0')
  const gap = prop(p, 'gap', palette.blockGap)
  const radius = prop(p, 'radius', '0')
  const bg = prop(p, 'bg')
  const frame = boolProp(p, 'frame', false)
  const clip = boolProp(p, 'clip', radius !== '0')
  // 形成 BFC（有圆角裁切/边框）后，最后一块的下外边距不再与容器折叠，会多出一段。
  // `trim` 就在正文容器上补一个反向外边距把它抵掉。
  const trim = boolProp(p, 'trim', clip || frame)
  const flush = boolProp(p, 'flush', true)

  const outer = css({
    margin: `0 0 ${gap}`,
    'margin-left': inset !== 0 ? `-${inset}px` : undefined,
    'margin-right': inset !== 0 ? `-${inset}px` : undefined,
    padding: pad !== '0' ? pad : undefined,
    'background-color': bg || undefined,
    border: frame ? `1px solid ${palette.divider}` : undefined,
    'border-radius': radius !== '0' ? radius : undefined,
    overflow: clip ? 'hidden' : undefined,
  })

  return (
    `<section style="${outer}">` +
    layoutBody(node, ctx, { style: { 'margin-bottom': trim ? `-${palette.blockGap}` : undefined }, flush }) +
    `</section>`
  )
}

// ---------------------------------------------------------------- screen

/**
 * 全幅色块屏：整屏一色块，可上下出血，内部可嵌套任意组件。
 *
 * 与 `:::background` 的区别是**尺度与目的**：background 是 14–16px 内边距的「表格块」，
 * 用来给一段话上底色；screen 是「一屏一构图」，默认 44px 内边距 + 垂直居中的标题区。
 */
function renderScreen(node: ComponentNode, ctx: RenderContext): string {
  const p = node.props
  const palette = ctx.palette
  const tone = resolveTone(prop(p, 'tone', 'primary'), palette)
  const variant = prop(p, 'variant', 'solid')
  const inset = bleedInset(prop(p, 'edge'), palette)
  const pad = prop(p, 'pad', '44px 26px')
  const gap = prop(p, 'gap', palette.blockGap)
  const radius = prop(p, 'radius', '0')
  const minHeight = prop(p, 'min-height')
  const align = prop(p, 'align', 'left')
  const valign = prop(p, 'valign', 'center')
  const bg = prop(p, 'bg')
  const fg = prop(p, 'fg')
  const eyebrow = prop(p, 'eyebrow')
  const title = prop(p, 'title')
  const subtitle = prop(p, 'subtitle')
  const titleSize = prop(p, 'title-size', '26px')
  const recolor = boolProp(p, 'recolor', true)

  let backgroundColor: string
  let backgroundImage: string | undefined
  let defaultFg: string
  if (variant === 'soft') {
    backgroundColor = tone.soft
    defaultFg = palette.text
  } else if (variant === 'outline') {
    backgroundColor = 'transparent'
    defaultFg = palette.text
  } else if (variant === 'gradient') {
    backgroundColor = tone.base
    backgroundImage = `linear-gradient(160deg, ${tone.base}, ${darken(tone.base, 0.28)})`
    defaultFg = tone.onBase
  } else {
    backgroundColor = tone.base
    defaultFg = tone.onBase
  }
  // 显式 bg 时不猜字色，按背景亮度取黑或白。
  if (bg) {
    backgroundColor = bg
    backgroundImage = undefined
    defaultFg = contrastText(bg)
  }
  const color = fg || defaultFg

  const eyebrowHtml = eyebrow
    ? `<section${ctx.slot('eyebrow')} style="${css({
        'font-size': '12px',
        'letter-spacing': '3px',
        'font-weight': '600',
        'line-height': '1.6',
        'margin-bottom': '12px',
        opacity: 0.74,
      })}">${escapeHtml(eyebrow)}</section>`
    : ''
  const titleHtml = title
    ? `<section${ctx.slot('title')} style="${css({
        'font-size': titleSize,
        'font-weight': '700',
        'line-height': '1.32',
        'letter-spacing': '0.5px',
      })}">${escapeHtml(title)}</section>`
    : ''
  const subtitleHtml = subtitle
    ? `<section${ctx.slot('subtitle')} style="${css({
        'font-size': '14px',
        'line-height': '1.8',
        'margin-top': '14px',
        opacity: 0.86,
      })}">${escapeHtml(subtitle)}</section>`
    : ''

  const bodyHtml = layoutBody(node, ctx, {
    style: { width: '100%', 'margin-top': title || eyebrow || subtitle ? '18px' : undefined },
    fg: color,
    recolor,
    flush: boolProp(p, 'flush', true),
  })

  const outer = css({
    display: 'flex',
    'flex-direction': 'column',
    'justify-content': valign === 'start' ? 'flex-start' : 'center',
    'align-items': align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start',
    'text-align': align === 'center' ? 'center' : align === 'right' ? 'right' : 'left',
    'box-sizing': 'border-box',
    margin: `0 0 ${gap}`,
    'margin-left': inset !== 0 ? `-${inset}px` : undefined,
    'margin-right': inset !== 0 ? `-${inset}px` : undefined,
    padding: pad,
    'min-height': minHeight || undefined,
    'background-color': backgroundColor,
    'background-image': backgroundImage,
    border: variant === 'outline' ? `1px solid ${tone.base}` : undefined,
    'border-radius': radius !== '0' ? radius : undefined,
    overflow: radius !== '0' ? 'hidden' : undefined,
    color,
  })

  return `<section style="${outer}">${eyebrowHtml}${titleHtml}${subtitleHtml}${bodyHtml}</section>`
}

// ---------------------------------------------------------------- overlap

/**
 * 纵向叠压：把本块向上收进，压住上一块（负 `margin-top` + `z-index`）。
 *
 * 这是海报感最核心的一手 —— 没有它两屏之间永远是一条白缝，整篇立刻退回「文章配图」。
 */
function renderOverlap(node: ComponentNode, ctx: RenderContext): string {
  const p = node.props
  const palette = ctx.palette
  const pull = pullAmount(prop(p, 'pull', prop(p, 'overlap')), palette)
  const z = prop(p, 'z')
  const gap = prop(p, 'gap', '0')
  const radius = prop(p, 'radius', '0')
  const bg = prop(p, 'bg')
  const fg = prop(p, 'fg')
  const pad = prop(p, 'pad')
  const clip = boolProp(p, 'clip', radius !== '0')

  const outer = css({
    margin: `${pull !== 0 ? `-${pull}px` : '0'} 0 ${gap}`,
    'z-index': z || undefined,
    // z-index 对「非定位、非 flex 项」的块是无效的。`transform` 会创建层叠上下文，
    // 才让这只手在普通块流里真正生效（transform 属 GRAY 档，实测保留）。
    transform: z ? 'translateZ(0)' : undefined,
    'background-color': bg || undefined,
    color: fg || undefined,
    padding: pad || undefined,
    'border-radius': radius !== '0' ? radius : undefined,
    overflow: clip ? 'hidden' : undefined,
  })

  return (
    `<section style="${outer}">` +
    layoutBody(node, ctx, {
      fg,
      recolor: boolProp(p, 'recolor', Boolean(fg)),
      flush: boolProp(p, 'flush', true),
    }) +
    `</section>`
  )
}

// ---------------------------------------------------------------- split / col

/**
 * 两栏拼贴容器。
 *
 * 它只负责「把直接子块排成一行」：子块自己决定宽度（`:::col{span=6}`），
 * 因此拆分比写在列上而不是容器上 —— 容器不需要知道有几列、谁占多少。
 * 没有子块时什么都不输出，退化成普通流式。
 */
function renderSplit(node: ComponentNode, ctx: RenderContext): string {
  const childrenHtml = ctx.renderChildren(node)
  if (!childrenHtml.trim()) return ''
  const p = node.props
  const palette = ctx.palette
  const gap = prop(p, 'gap', '0')
  const gapY = prop(p, 'gap', palette.blockGap)
  const align = prop(p, 'align', 'stretch')
  const wrap = boolProp(p, 'wrap', false)
  const column = prop(p, 'dir', 'row') === 'column'
  const inset = bleedInset(prop(p, 'edge'), palette)

  const alignItems =
    align === 'center'
      ? 'center'
      : align === 'start' || align === 'top'
        ? 'flex-start'
        : align === 'end' || align === 'bottom'
          ? 'flex-end'
          : 'stretch'

  const outer = css({
    margin: `0 0 ${gapY}`,
    'margin-left': inset !== 0 ? `-${inset}px` : undefined,
    'margin-right': inset !== 0 ? `-${inset}px` : undefined,
  })
  const inner = css({
    display: 'flex',
    'flex-direction': column ? 'column' : 'row',
    'flex-wrap': wrap ? 'wrap' : undefined,
    gap,
    'align-items': alignItems,
  })

  return (
    `<section style="${outer}">` +
    `<section data-swx-body="1"${ctx.slot('body')} style="${inner}">${childrenHtml}</section>` +
    `</section>`
  )
}

/**
 * 拼贴里的一列。
 *
 * `span` 是权重（`6` + `4` = 60% / 40%），用 `flex: <span> 1 0%` 表达：
 * 百分比宽度 + `gap` 会溢出，权重分配则不会。
 * `pull` 让本列向左压进前一列（重叠），配合 `z` 决定谁在上面。
 * 不在 `:::split` 里时它就是个普通块（`flex` 声明对非 flex 项无效），因此可以随便套。
 */
function renderCol(node: ComponentNode, ctx: RenderContext): string {
  const p = node.props
  const span = Math.max(0.01, numProp(p, 'span', numProp(p, 'w', 1)))
  const pull = Math.abs(pxOf(prop(p, 'pull')) ?? 0)
  const z = prop(p, 'z')
  const pad = prop(p, 'pad')
  const bg = prop(p, 'bg')
  const fg = prop(p, 'fg')
  const radius = prop(p, 'radius', '0')
  const align = prop(p, 'align')
  const valign = prop(p, 'valign')

  const outer = css({
    flex: `${span} 1 0%`,
    'min-width': 0,
    'box-sizing': 'border-box',
    'margin-left': pull !== 0 ? `-${pull}px` : undefined,
    // 与 overlap 同理：普通块流里 z-index 无效，transform 建层叠上下文后才生效。
    'z-index': z || undefined,
    transform: z && !valign ? 'translateZ(0)' : undefined,
    padding: pad || undefined,
    'background-color': bg || undefined,
    color: fg || undefined,
    'border-radius': radius !== '0' ? radius : undefined,
    overflow: radius !== '0' ? 'hidden' : undefined,
    'text-align': align || undefined,
    display: valign ? 'flex' : undefined,
    'flex-direction': valign ? 'column' : undefined,
    'justify-content': valign === 'center' ? 'center' : valign === 'end' ? 'flex-end' : undefined,
  })

  return (
    `<section style="${outer}">` +
    layoutBody(node, ctx, {
      fg,
      recolor: boolProp(p, 'recolor', Boolean(fg)),
      flush: boolProp(p, 'flush', true),
    }) +
    `</section>`
  )
}

export const posterComponents: Record<string, (node: ComponentNode, ctx: RenderContext) => string> = {
  bleed: renderBleed,
  screen: renderScreen,
  overlap: renderOverlap,
  split: renderSplit,
  col: renderCol,
}
