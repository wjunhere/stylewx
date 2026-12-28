/**
 * 文章级组件：cover（封面头图）/ end-card（结尾卡片）。
 */
import { defineComponent, renderersOf, TONE_CHOICES } from '../definition.js'
import { css, escapeHtml, prop } from '../style.js'
import { resolveTone, scrim } from '../palette.js'
import { svgAnimate, svgRect, svgRoot, svgText } from '../svg.js'
import { truncateEm, wrapText } from '../text.js'
import type { ComponentNode, RenderContext } from '../types.js'

/** 封面：有图时用 SVG 图 + 文字叠层，无图时用主题渐变。 */
function renderCover(node: ComponentNode, ctx: RenderContext): string {
  const palette = ctx.palette
  const p = node.props
  const tone = resolveTone(prop(p, 'tone', 'primary'), palette)
  const title = prop(p, 'title') || node.body.trim().split(/\r?\n/)[0] || ''
  const subtitle = prop(p, 'subtitle')
  const author = prop(p, 'author')
  const date = prop(p, 'date')
  const image = prop(p, 'image') || prop(p, 'src')
  const height = Number(prop(p, 'height', '220')) || 220
  const width = 320

  const titleLines = wrapText(title, 13)
  const meta = [author, date].filter(Boolean).join('  ·  ')
  const titleSize = titleLines.length > 1 ? 20 : 23
  const lineHeight = Math.round(titleSize * 1.35)
  const blockH = titleLines.length * lineHeight + (subtitle ? 24 : 0) + (meta ? 24 : 0)
  const startY = Math.max(46, (height - blockH) / 2 + titleSize)

  const background = image
    ? `<image href="${escapeHtml(image)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"></image>` +
      svgRect({ x: 0, y: 0, width, height, fill: scrim('#000000', 0.42) })
    : svgRect({ x: 0, y: 0, width, height, fill: tone.base }) +
      svgRect({ x: 0, y: 0, width, height: 4, fill: tone.strong }) +
      svgRect({
        x: 0,
        y: 0,
        width,
        height,
        fill: 'none',
      })

  const textColor = image ? '#ffffff' : tone.onBase

  const titleNodes = titleLines
    .map((line, i) =>
      svgText({
        x: width / 2,
        y: startY + i * lineHeight,
        text: escapeHtml(truncateEm(line, 15)),
        size: titleSize,
        fill: textColor,
        anchor: 'middle',
        weight: 700,
        family: palette.fontFamily,
        children: svgAnimate({
          attributeName: 'opacity',
          from: '0',
          to: '1',
          dur: '0.8s',
          begin: '0s',
          fill: 'freeze',
        }),
      }),
    )
    .join('')

  const afterTitle = startY + titleLines.length * lineHeight
  const subtitleNode = subtitle
    ? svgText({
        x: width / 2,
        y: afterTitle - 2,
        text: escapeHtml(truncateEm(subtitle, 22)),
        size: 13,
        fill: textColor,
        anchor: 'middle',
        opacity: 0.85,
        family: palette.fontFamily,
      })
    : ''
  const metaNode = meta
    ? svgText({
        x: width / 2,
        y: afterTitle + (subtitle ? 22 : 0),
        text: escapeHtml(meta),
        size: 11.5,
        fill: textColor,
        anchor: 'middle',
        opacity: 0.72,
        family: palette.fontFamily,
      })
    : ''

  const svg = svgRoot({
    viewBox: `0 0 ${width} ${height}`,
    children: background + titleNodes + subtitleNode + metaNode,
    style: { 'border-radius': palette.radiusLg, overflow: 'hidden' },
  })

  return `<section style="${css({ margin: `0 0 ${palette.blockGap}` })}">${svg}</section>`
}

/** 结尾卡片：署名 / 关注引导 / 下期预告。 */
function renderEndCard(node: ComponentNode, ctx: RenderContext): string {
  const palette = ctx.palette
  const p = node.props
  const tone = resolveTone(prop(p, 'tone', 'primary'), palette)
  const title = prop(p, 'title', node.name === 'follow' ? '关注我们' : '感谢阅读')
  const text = prop(p, 'text')
  const hasText = Boolean(text) || Boolean(node.body.trim())
  const footer = prop(p, 'footer')

  const dots = ['', '', '']
    .map(
      () =>
        `<span style="${css({
          width: '5px',
          height: '5px',
          'border-radius': '50%',
          'background-color': tone.base,
          display: 'inline-block',
          margin: '0 3px',
          opacity: '0.55',
        })}"></span>`,
    )
    .join('')

  return `<section style="${css({
    margin: `26px 0 0`,
    'background-image': `linear-gradient(160deg, ${tone.soft}, #ffffff)`,
    'background-color': '#ffffff',
    border: `1px solid ${tone.soft}`,
    'border-radius': palette.radiusLg,
    padding: '22px 18px',
    'text-align': 'center',
  })}">` +
    `<section style="${css({ 'margin-bottom': '12px' })}">${dots}</section>` +
    `<section${ctx.slot('title')} style="${css({
      'font-size': '17px',
      'font-weight': '700',
      color: tone.strong,
      'letter-spacing': '1px',
      'margin-bottom': hasText ? '10px' : '0',
    })}">${escapeHtml(title)}</section>` +
    (hasText
      ? `<section style="${css({
          'font-size': '13.5px',
          color: palette.muted,
          'line-height': '1.85',
        })}"><span data-swx-body="1"${ctx.slot('text')}>${text ? ctx.renderMarkdown(text) : ctx.renderChildren(node)}</span></section>`
      : '') +
    (footer
      ? `<section${ctx.slot('footer')} style="${css({
          'font-size': '12px',
          color: palette.weak,
          'margin-top': '14px',
          'letter-spacing': '1px',
        })}">${escapeHtml(footer)}</section>`
      : '') +
    `</section>`
}

export const coverDefinition = defineComponent({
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
  body: 'props',
  selfContained: true,
  render: renderCover,
})

export const endCardDefinition = defineComponent({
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
  aliases: ['follow'],
  slots: ['title', 'text', 'footer'],
  render: renderEndCard,
})

export const articleDefinitions = [coverDefinition, endCardDefinition]

export const articleComponents: Record<string, (node: ComponentNode, ctx: RenderContext) => string> =
  renderersOf(articleDefinitions)
