/**
 * 装饰类组件：divider / section-title / badge / callout / canvas / background。
 * 背景一律使用 CSS 渐变（`background-image` 实测在微信草稿 API 保留），不依赖外部图片。
 */
import { defineComponent, renderersOf, TONE_CHOICES } from '../definition.js'
import { css, escapeHtml, boolProp, prop } from '../style.js'
import { resolveTone } from '../palette.js'
import { svgAnimate, svgPath, svgRoot } from '../svg.js'
import type { ComponentNode, RenderContext } from '../types.js'

/** 纯 CSS 纹理（repeat-linear-gradient，无需外部资源）。 */
function texture(name: string, tone: string): string | undefined {
  switch (name) {
    case 'grid':
      return `repeating-linear-gradient(0deg, ${tone} 0 1px, transparent 1px 22px), repeating-linear-gradient(90deg, ${tone} 0 1px, transparent 1px 22px)`
    case 'dots':
      return `radial-gradient(${tone} 1.2px, transparent 1.2px)`
    case 'lines':
      return `repeating-linear-gradient(0deg, ${tone} 0 1px, transparent 1px 8px)`
    case 'diagonal':
      return `repeating-linear-gradient(45deg, ${tone} 0 1px, transparent 1px 10px)`
    case 'paper':
      return `repeating-linear-gradient(0deg, ${tone} 0 1px, transparent 1px 28px)`
    default:
      return undefined
  }
}

/** 分割线。 */
function renderDivider(node: ComponentNode, ctx: RenderContext): string {
  const palette = ctx.palette
  const p = node.props
  const tone = resolveTone(prop(p, 'tone', 'primary'), palette)
  const style = prop(p, 'style', 'line')
  const text = prop(p, 'text')
  const margin = `18px 0`

  if (style === 'wave') {
    const svg = svgRoot({
      viewBox: '0 0 320 16',
      children: svgPath({
        d: 'M0 8 Q20 0 40 8 T80 8 T120 8 T160 8 T200 8 T240 8 T280 8 T320 8',
        stroke: tone.base,
        strokeWidth: 2,
        fill: 'none',
        strokeLinecap: 'round',
      }),
      style: { height: '16px' },
    })
    return `<section style="${css({ margin })}">${svg}</section>`
  }

  if (style === 'gradient') {
    return `<section style="${css({
      margin,
      height: '3px',
      'border-radius': '2px',
      'background-image': `linear-gradient(90deg, transparent, ${tone.base}, transparent)`,
    })}"></section>`
  }

  if (style === 'dot') {
    const dots = Array.from({ length: 3 }, () =>
      `<span style="${css({
        width: '5px',
        height: '5px',
        'border-radius': '50%',
        'background-color': tone.base,
        display: 'inline-block',
        margin: '0 4px',
        opacity: '0.7',
      })}"></span>`,
    ).join('')
    return `<section style="${css({ margin, 'text-align': 'center' })}">${dots}</section>`
  }

  if (text) {
    return `<section style="${css({
      margin,
      display: 'flex',
      'align-items': 'center',
      gap: '12px',
    })}">` +
      `<section style="${css({ flex: 1, height: '1px', 'background-color': palette.divider })}"></section>` +
      `<span style="${css({
        'font-size': '12.5px',
        color: tone.strong,
        'letter-spacing': '2px',
        'flex-shrink': 0,
      })}">${escapeHtml(text)}</span>` +
      `<section style="${css({ flex: 1, height: '1px', 'background-color': palette.divider })}"></section></section>`
  }

  return `<section style="${css({
    margin,
    height: '1px',
    'background-color': palette.divider,
  })}"></section>`
}

/** 带序号 / 副标题的章节标题。 */
function renderSectionTitle(node: ComponentNode, ctx: RenderContext): string {
  const palette = ctx.palette
  const p = node.props
  const tone = resolveTone(prop(p, 'tone', 'primary'), palette)
  const index = prop(p, 'index')
  const title = prop(p, 'title') || node.body.trim().split(/\r?\n/)[0] || ''
  const subtitle = prop(p, 'subtitle')
  const center = prop(p, 'align', 'left') === 'center'

  const indexHtml = index
    ? `<section${ctx.slot('index')} style="${css({
        'font-size': '30px',
        'font-weight': '800',
        color: tone.base,
        'line-height': '1',
        opacity: '0.28',
        'font-family': 'Georgia, "Times New Roman", serif',
        'margin-bottom': '-6px',
      })}">${escapeHtml(index)}</section>`
    : ''

  const titleHtml = `<section${ctx.slot('title')} style="${css({
    'font-size': '19px',
    'font-weight': '700',
    color: palette.text,
    'line-height': '1.4',
    'letter-spacing': '0.5px',
  })}">${escapeHtml(title)}</section>`

  const underline = `<section${ctx.slot('underline')} style="${css({
    width: '36px',
    height: '3px',
    'border-radius': '2px',
    'background-image': `linear-gradient(90deg, ${tone.base}, ${tone.soft})`,
    margin: center ? '9px auto 0' : '9px 0 0',
  })}"></section>`

  const subtitleHtml = subtitle
    ? `<section${ctx.slot('subtitle')} style="${css({
        'font-size': '12.5px',
        color: palette.weak,
        'letter-spacing': '1.5px',
        'margin-top': '8px',
      })}">${escapeHtml(subtitle)}</section>`
    : ''

  return `<section style="${css({
    margin: `26px 0 14px`,
    'text-align': center ? 'center' : 'left',
  })}">${indexHtml}${titleHtml}${underline}${subtitleHtml}</section>`
}

/** 标签 / 徽章。 */
function renderBadge(node: ComponentNode, ctx: RenderContext): string {
  const palette = ctx.palette
  const p = node.props
  const tone = resolveTone(prop(p, 'tone', 'primary'), palette)
  const text = prop(p, 'text') || node.body.trim()
  const outline = boolProp(p, 'outline', false)
  const block = boolProp(p, 'block', false)

  const style = css({
    display: block ? 'block' : 'inline-block',
    'font-size': prop(p, 'size', '12.5px'),
    'font-weight': '600',
    'line-height': '1.5',
    padding: '3px 10px',
    'border-radius': '999px',
    'background-color': outline ? 'transparent' : tone.base,
    color: outline ? tone.strong : tone.onBase,
    border: outline ? `1px solid ${tone.base}` : undefined,
    margin: block ? `0 0 ${palette.blockGap}` : '0 4px 4px 0',
    'text-align': 'center',
  })

  return `<span style="${style}">${escapeHtml(text)}</span>`
}

const CALLOUT_ICONS: Record<string, string> = {
  info: 'i',
  tip: '✓',
  important: '!',
  warning: '!',
  danger: '×',
  success: '✓',
  note: '✎',
  primary: '★',
  neutral: '·',
}

/** 提示框（兼容旧 `:::warning 标题` 写法）。 */
function renderCallout(node: ComponentNode, ctx: RenderContext): string {
  const palette = ctx.palette
  const p = node.props
  const type = prop(p, 'type', node.name === 'callout' ? 'info' : node.name)
  const tone = resolveTone(type, palette)
  const title = prop(p, 'title', type)
  const icon = prop(p, 'icon', CALLOUT_ICONS[type] ?? 'i')

  return `<section style="${css({
    margin: `0 0 ${palette.blockGap}`,
    'background-color': tone.soft,
    'border-left': `4px solid ${tone.base}`,
    // 只在右侧收圆角：左边贴着那条色线，读起来是「一条注」而不是「一个盒子」。
    // 盒子是 card 的活 —— 两个组件长得一样时，读者分不出哪块是强调、哪块是容器。
    'border-radius': `0 ${palette.radiusSm} ${palette.radiusSm} 0`,
    padding: '12px 16px',
  })}">` +
    `<section${ctx.slot('title')} style="${css({
      'font-size': '13px',
      'font-weight': '600',
      'letter-spacing': '0.5px',
      color: tone.strong,
      'margin-bottom': '5px',
    })}">` +
    `<span style="${css({ color: tone.base, 'margin-right': '5px' })}">${escapeHtml(icon)}</span>` +
    `<span>${escapeHtml(title)}</span></section>` +
    `<section data-swx-body="1"${ctx.slot('body')} style="${css({ 'font-size': '13.5px', color: palette.text, 'line-height': '1.75' })}">${ctx.renderChildren(
      node,
    )}</section></section>`
}

/** 整篇画布：给全文一个统一的背景与内边距。 */
function renderCanvas(node: ComponentNode, ctx: RenderContext): string {
  const palette = ctx.palette
  const p = node.props
  const kind = prop(p, 'tone', 'paper')
  // 未显式指定 padding 时，接手主题声明的页边距（此时根节点已不再输出 padding），
  // 避免「主题 pagePadding + 画布 padding」叠加导致正文被挤得太窄。
  // 用 || 而非 ??：prop() 缺参时返回的是空字符串，?? 短路不了。
  const padding = prop(p, 'padding') || palette.pagePadding || '16px'
  const radius = prop(p, 'radius', palette.radiusLg)
  const bg = prop(p, 'bg')

  let backgroundImage: string | undefined
  // 注意：prop() 缺参返回空字符串，?? 不会短路，必须用 ||
  let backgroundColor = bg || palette.canvasBg

  if (!bg) {
    if (kind === 'gradient') {
      backgroundImage = `linear-gradient(160deg, ${palette.primarySoft}, #ffffff 55%, ${palette.primarySoft})`
      backgroundColor = '#ffffff'
    } else {
      backgroundImage = texture(kind, 'rgba(0,0,0,0.04)')
    }
  }

  const inner = `<section data-swx-body="1">${ctx.renderChildren(node)}</section>`

  return `<section style="${css({
    'background-color': backgroundColor,
    'background-image': backgroundImage,
    'background-size': kind === 'dots' ? '14px 14px' : undefined,
    'border-radius': radius,
    padding,
    border: `1px solid ${palette.divider}`,
    color: palette.text,
  })}">${inner}</section>`
}

/** 局部背景块。 */
function renderBackground(node: ComponentNode, ctx: RenderContext): string {
  const palette = ctx.palette
  const p = node.props
  const tone = resolveTone(prop(p, 'tone', 'primary'), palette)
  const kind = prop(p, 'variant', 'soft')
  const padding = prop(p, 'padding', '14px 16px')

  let style
  if (kind === 'gradient') {
    style = css({
      'background-image': `linear-gradient(135deg, ${tone.soft}, #ffffff)`,
      'background-color': '#ffffff',
    })
  } else if (kind === 'solid') {
    style = css({ 'background-color': tone.base, color: tone.onBase })
  } else if (kind === 'outline') {
    style = css({ 'background-color': 'transparent', border: `1px solid ${tone.base}` })
  } else {
    style = css({ 'background-color': tone.soft })
  }

  return `<section style="${css({
    margin: `0 0 ${palette.blockGap}`,
    'border-radius': palette.radius,
    padding,
  })};${style}"><section data-swx-body="1">${ctx.renderChildren(node)}</section></section>`
}

/** 自动描边动画（下划线 / 对勾 / 波浪），用于强调。 */
function renderDraw(node: ComponentNode, ctx: RenderContext): string {
  const palette = ctx.palette
  const p = node.props
  const tone = resolveTone(prop(p, 'tone', 'primary'), palette)
  const kind = prop(p, 'shape', 'underline')
  const duration = prop(p, 'duration', '1.6s')
  const loop = boolProp(p, 'loop', false)
  const text = prop(p, 'text') || node.body.trim()

  const paths: Record<string, string> = {
    underline: 'M4 18 C 60 8, 140 26, 216 12',
    wave: 'M4 14 Q28 2 52 14 T100 14 T148 14 T196 14 T244 14 T292 14',
    check: 'M12 26 L26 40 L56 8',
    circle: 'M60 8 A 34 34 0 1 1 59.9 8',
  }
  const d = paths[kind] ?? paths['underline'] ?? 'M4 18 C 60 8, 140 26, 216 12'
  const length = Math.round(measurePath(d))

  const svg = svgRoot({
    viewBox: kind === 'check' ? '0 0 68 48' : kind === 'circle' ? '0 0 120 120' : '0 0 320 36',
    children:
      svgPath({
        d,
        stroke: tone.base,
        strokeWidth: kind === 'circle' ? 6 : 4,
        fill: 'none',
        strokeLinecap: 'round',
        strokeDasharray: `${length}`,
        strokeDashoffset: loop ? undefined : 0,
        children: svgAnimate({
          attributeName: 'stroke-dashoffset',
          from: String(length),
          to: '0',
          dur: duration,
          repeatCount: loop ? 'indefinite' : '1',
          fill: loop ? undefined : 'freeze',
        }),
      }),
    style: { height: kind === 'check' ? '48px' : kind === 'circle' ? '120px' : '36px' },
  })

  const caption = text
    ? `<section style="${css({
        'font-size': '13px',
        color: palette.muted,
        'text-align': 'center',
        'margin-top': '2px',
      })}">${escapeHtml(text)}</section>`
    : ''

  return `<section style="${css({ margin: `0 0 ${palette.blockGap}` })}">${svg}${caption}</section>`
}

/** 粗略估算路径长度，用于描边动画的 dasharray。 */
function measurePath(d: string): number {
  const nums = d.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? []
  let len = 0
  for (let i = 0; i + 1 < nums.length; i += 2) {
    const dx = (nums[i + 2] ?? nums[i] ?? 0) - (nums[i] ?? 0)
    const dy = (nums[i + 3] ?? nums[i + 1] ?? 0) - (nums[i + 1] ?? 0)
    len += Math.hypot(dx, dy)
  }
  return Math.max(40, len)
}

export const dividerDefinition = defineComponent({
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
  body: 'props',
  selfContained: true,
  render: renderDivider,
})

export const sectionTitleDefinition = defineComponent({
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
  slots: ['index', 'title', 'underline', 'subtitle'],
  body: 'props',
  selfContained: true,
  render: renderSectionTitle,
})

export const badgeDefinition = defineComponent({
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
  body: 'props',
  selfContained: true,
  render: renderBadge,
})

export const calloutDefinition = defineComponent({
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
  aliases: ['info', 'tip', 'important', 'warning', 'danger', 'success', 'note'],
  slots: ['title', 'body'],
  trailingTitle: true,
  render: renderCallout,
})

export const backgroundDefinition = defineComponent({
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
  render: renderBackground,
})

export const canvasDefinition = defineComponent({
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
  render: renderCanvas,
})

export const drawDefinition = defineComponent({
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
  render: renderDraw,
})

export const decorDefinitions = [
  dividerDefinition,
  sectionTitleDefinition,
  badgeDefinition,
  calloutDefinition,
  canvasDefinition,
  backgroundDefinition,
  drawDefinition,
]

export const decorComponents: Record<string, (node: ComponentNode, ctx: RenderContext) => string> =
  renderersOf(decorDefinitions)
