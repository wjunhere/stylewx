/**
 * 结构类组件：card / timeline / steps / compare / quote / toc。
 */
import { defineComponent, renderersOf, TONE_CHOICES } from '../definition.js'
import { css, escapeAttr, escapeHtml, boolProp, prop } from '../style.js'
import { resolveTone } from '../palette.js'
import type { ComponentNode, RenderContext } from '../types.js'

interface Row {
  label: string
  text: string
}

/** 从列表式正文里解析 `标签 | 内容` 行。 */
function parseRows(body: string): Row[] {
  const rows: Row[] = []
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const m = /^(?:[-*+]|\d+[.)])\s*(.+)$/.exec(line)
    const content = m ? (m[1] as string) : line
    const parts = content.split('|')
    if (parts.length >= 2) {
      rows.push({ label: (parts[0] ?? '').trim(), text: parts.slice(1).join('|').trim() })
    } else {
      rows.push({ label: '', text: content.trim() })
    }
  }
  return rows
}

/** 卡片容器：标题 + 内容。 */
function renderCard(node: ComponentNode, ctx: RenderContext): string {
  const palette = ctx.palette
  const p = node.props
  const tone = resolveTone(prop(p, 'tone', 'primary'), palette)
  const title = prop(p, 'title')
  const icon = prop(p, 'icon')
  const footer = prop(p, 'footer')
  const variant = prop(p, 'variant', 'soft')

  const header = title
    ? `<section${ctx.slot('title')} style="${css({
        display: 'flex',
        'align-items': 'center',
        gap: '7px',
        'font-size': '15px',
        'font-weight': '600',
        color: palette.text,
        'padding-bottom': '9px',
        'border-bottom': `1px solid ${palette.divider}`,
        'margin-bottom': '11px',
      })}">${
        icon
          ? `<span${ctx.slot('titleIcon')} style="${css({ 'font-size': '16px', 'line-height': '1' })}">${escapeHtml(icon)}</span>`
          : `<span style="${css({
              width: '4px',
              height: '15px',
              'border-radius': '2px',
              'background-color': tone.base,
              display: 'inline-block',
              'flex-shrink': 0,
            })}"></span>`
      }<span>${escapeHtml(title)}</span></section>`
    : ''

  const inner = ctx.renderChildren(node)
  const footerHtml = footer
    ? `<section${ctx.slot('footer')} style="${css({
        'font-size': '12.5px',
        color: palette.weak,
        'margin-top': '10px',
        'padding-top': '8px',
        'border-top': `1px solid ${palette.divider}`,
      })}">${escapeHtml(footer)}</section>`
    : ''

  const outer = css({
    margin: `0 0 ${palette.blockGap}`,
    'background-color': variant === 'plain' ? '#ffffff' : palette.cardBg,
    border: `1px solid ${palette.cardBorder}`,
    'border-radius': palette.radius,
    padding: '15px 16px',
    'box-shadow': variant === 'raised' ? `0 6px 20px ${palette.cardBorder}` : undefined,
  })

  return `<section style="${outer}">${header}<section data-swx-body="1"${ctx.slot('body')}>${inner}</section>${footerHtml}</section>`
}

/** 时间线。 */
function renderTimeline(node: ComponentNode, ctx: RenderContext): string {
  const palette = ctx.palette
  const p = node.props
  const tone = resolveTone(prop(p, 'tone', 'primary'), palette)
  const rows = parseRows(node.body)
  const title = prop(p, 'title')

  const items = rows
    .map((row, index) => {
      const isLast = index === rows.length - 1
      const dot = `<section style="${css({
        width: '11px',
        height: '11px',
        'border-radius': '50%',
        'background-color': tone.base,
        'box-shadow': `0 0 0 3px ${tone.soft}`,
        'flex-shrink': 0,
        'margin-top': '4px',
      })}"></section>`
      const rail = isLast
        ? ''
        : `<section style="${css({
            width: '2px',
            'background-color': tone.soft,
            flex: 1,
            'min-height': '14px',
            margin: '3px 0 0 0',
          })}"></section>`
      return (
        `<section style="${css({ display: 'flex', gap: '11px', 'align-items': 'flex-start' })}">` +
        `<section style="${css({ display: 'flex', 'flex-direction': 'column', 'align-items': 'center', width: '11px', 'flex-shrink': 0 })}">${dot}${rail}</section>` +
        `<section style="${css({ flex: 1, 'padding-bottom': isLast ? '0' : '14px', 'min-width': 0 })}">` +
        (row.label
          ? `<section style="${css({
              'font-size': '12.5px',
              'font-weight': '600',
              color: tone.strong,
              'margin-bottom': '3px',
            })}">${escapeHtml(row.label)}</section>`
          : '') +
        `<section style="${css({ 'font-size': '13.5px', color: palette.text, 'line-height': '1.7' })}">${ctx.renderMarkdown(row.text)}</section>` +
        `</section></section>`
      )
    })
    .join('')

  const header = title
    ? `<section style="${css({
        'font-size': '14px',
        'font-weight': '600',
        color: palette.text,
        'margin-bottom': '12px',
      })}">${escapeHtml(title)}</section>`
    : ''

  return `<section style="${css({
    margin: `0 0 ${palette.blockGap}`,
    'background-color': '#ffffff',
    border: `1px solid ${palette.cardBorder}`,
    'border-radius': palette.radius,
    padding: '16px',
  })}">${header}${items}</section>`
}

/** 步骤条（横向编号 + 说明）。 */
function renderSteps(node: ComponentNode, ctx: RenderContext): string {
  const palette = ctx.palette
  const p = node.props
  const tone = resolveTone(prop(p, 'tone', 'primary'), palette)
  const rows = parseRows(node.body)
  const vertical = prop(p, 'layout', 'vertical') !== 'horizontal'

  if (!vertical) {
    const width = `${(100 - (rows.length - 1)) / rows.length}%`
    const items = rows
      .map((row, i) => {
        const chip = `<section style="${css({
          width: '24px',
          height: '24px',
          'border-radius': '50%',
          'background-color': tone.base,
          color: tone.onBase,
          'font-size': '13px',
          'font-weight': '600',
          'line-height': '24px',
          'text-align': 'center',
          'margin-bottom': '8px',
        })}">${i + 1}</section>`
        return (
          `<section style="${css({ width })}">${chip}` +
          (row.label
            ? `<section style="${css({ 'font-size': '13px', 'font-weight': '600', color: palette.text, 'margin-bottom': '3px' })}">${escapeHtml(row.label)}</section>`
            : '') +
          `<section style="${css({ 'font-size': '12px', color: palette.muted, 'line-height': '1.6' })}">${escapeHtml(row.text)}</section></section>`
        )
      })
      .join('')
    return `<section style="${css({
      margin: `0 0 ${palette.blockGap}`,
      display: 'flex',
      gap: '1%',
      'align-items': 'flex-start',
    })}">${items}</section>`
  }

  const items = rows
    .map((row, i) => {
      const chip = `<section style="${css({
        width: '26px',
        height: '26px',
        'border-radius': '50%',
        'background-color': tone.base,
        color: tone.onBase,
        'font-size': '13px',
        'font-weight': '600',
        'line-height': '26px',
        'text-align': 'center',
        'flex-shrink': 0,
      })}">${i + 1}</section>`
      return (
        `<section style="${css({
          display: 'flex',
          gap: '11px',
          'align-items': 'flex-start',
          'margin-bottom': i === rows.length - 1 ? '0' : '13px',
        })}">${chip}` +
        `<section style="${css({ flex: 1, 'min-width': 0 })}">` +
        (row.label
          ? `<section style="${css({ 'font-size': '14px', 'font-weight': '600', color: palette.text, 'margin-bottom': '3px' })}">${escapeHtml(row.label)}</section>`
          : '') +
        `<section style="${css({ 'font-size': '13px', color: palette.muted, 'line-height': '1.7' })}">${ctx.renderMarkdown(row.text)}</section>` +
        `</section></section>`
      )
    })
    .join('')

  return `<section style="${css({
    margin: `0 0 ${palette.blockGap}`,
    'background-color': palette.cardBg,
    'border-radius': palette.radius,
    padding: '16px',
  })}">${items}</section>`
}

/** 对比：把 Markdown 表格渲染成「旧 / 新」两栏卡片。 */
function renderCompare(node: ComponentNode, ctx: RenderContext): string {
  const palette = ctx.palette
  const p = node.props
  const lines = node.body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('|'))
  const cells = lines
    .filter((l) => !/^\|[\s:|-]+\|$/.test(l))
    .map((l) =>
      l
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim()),
    )
  if (cells.length < 2) return ctx.renderChildren(node)

  const header = cells[0] as string[]
  const body = cells.slice(1)
  const leftTone = resolveTone(prop(p, 'left-tone', 'neutral'), palette)
  const rightTone = resolveTone(prop(p, 'right-tone', 'primary'), palette)
  const side = prop(p, 'layout', 'stack') === 'side'
  const columnWidth = side ? '48%' : '100%'

  const column = (index: 0 | 1): string => {
    const tone = index === 0 ? leftTone : rightTone
    const title = header[index] ?? (index === 0 ? '旧' : '新')
    const rows = body
      .map((row) => {
        const text = row[index] ?? ''
        return `<section style="${css({
          'font-size': '13.5px',
          color: palette.text,
          'line-height': '1.7',
          padding: '7px 0',
          'border-top': `1px dashed ${palette.divider}`,
        })}">${ctx.renderMarkdown(text)}</section>`
      })
      .join('')
    return (
      `<section style="${css({
        width: side ? columnWidth : undefined,
        'box-sizing': 'border-box',
        'background-color': tone.soft,
        border: `1px solid ${tone.soft}`,
        'border-top': `3px solid ${tone.base}`,
        'border-radius': palette.radius,
        padding: '12px 14px',
      })}">` +
      `<section style="${css({
        'font-size': '13.5px',
        'font-weight': '600',
        color: tone.strong,
        'margin-bottom': '2px',
      })}">${escapeHtml(title)}</section>${rows}</section>`
    )
  }

  return `<section style="${css({
    margin: `0 0 ${palette.blockGap}`,
    display: 'flex',
    gap: side ? '4%' : '10px',
    'flex-direction': side ? 'row' : 'column',
    'align-items': 'stretch',
  })}">${column(0)}${column(1)}</section>`
}

/** 引用卡片：比原生 blockquote 更完整（引号、作者、出处）。 */
function renderQuote(node: ComponentNode, ctx: RenderContext): string {
  const palette = ctx.palette
  const p = node.props
  const tone = resolveTone(prop(p, 'tone', 'primary'), palette)
  const author = prop(p, 'author')
  const source = prop(p, 'source')

  const inner = ctx.renderChildren(node)
  // 落款：上面一条发丝线，右对齐。
  const attribution = author || source
    ? `<section${ctx.slot('author')} style="${css({
        'font-size': '12.5px',
        color: palette.muted,
        'margin-top': '12px',
        'padding-top': '8px',
        'border-top': `1px solid ${palette.divider}`,
        'text-align': 'right',
      })}">${author ? escapeHtml(author) : ''}${
        author && source ? ' · ' : ''
      }${source ? escapeHtml(source) : ''}</section>`
    : ''

  // quote 不做盒子：它要与 card（有边界的容器）、callout（贴在左线的提示）在形状上分开。
  // 引文就是一段话（大引号 + 正文 + 落款），不是一块面。
  return `<section style="${css({
    margin: `0 0 ${palette.blockGap}`,
  })}">` +
    `<section style="${css({
      'font-family': 'Georgia, "Times New Roman", serif',
      'font-size': '2.4em',
      'line-height': '0.8',
      color: tone.base,
      'margin-bottom': '4px',
    })}">“</section>` +
    `<section data-swx-body="1"${ctx.slot('text')} style="${css({ 'font-size': '15px', color: palette.text, 'line-height': '1.9' })}">${inner}</section>` +
    attribution +
    `</section>`
}

/** 目录：微信会拒绝 `href="#…"`，因此渲染为纯视觉编号目录。 */
function renderToc(node: ComponentNode, ctx: RenderContext): string {
  const palette = ctx.palette
  const p = node.props
  const tone = resolveTone(prop(p, 'tone', 'primary'), palette)
  const title = prop(p, 'title', '目录')
  const maxLevel = Number(prop(p, 'max-level', '2')) || 2
  const headings = ctx.headings.filter((h) => h.level >= 2 && h.level <= maxLevel)
  if (headings.length === 0) return ''

  const items = headings
    .map((h, i) => {
      const indent = h.level > 2 ? 'padding-left:16px;' : ''
      return (
        `<section style="${css({
          display: 'flex',
          gap: '8px',
          'align-items': 'baseline',
          padding: '5px 0',
          'border-bottom': i === headings.length - 1 ? undefined : `1px dashed ${palette.divider}`,
        })}">` +
        `<span style="${css({
          'font-size': '12px',
          color: tone.base,
          'font-weight': '600',
          'flex-shrink': 0,
          'min-width': '18px',
        })}">${String(i + 1).padStart(2, '0')}</span>` +
        `<span style="${indent}${css({ 'font-size': '13.5px', color: palette.text })}">${escapeHtml(h.text)}</span></section>`
      )
    })
    .join('')

  return `<section style="${css({
    margin: `0 0 ${palette.blockGap}`,
    'background-color': palette.cardBg,
    'border-radius': palette.radius,
    padding: '14px 16px',
  })}">` +
    `<section style="${css({
      'font-size': '13.5px',
      'font-weight': '600',
      color: tone.strong,
      'margin-bottom': '8px',
      'letter-spacing': '1px',
    })}">${escapeHtml(title)}</section>${items}</section>`
}

export const cardDefinition = defineComponent({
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
  slots: ['title', 'titleIcon', 'body', 'footer'],
  render: renderCard,
})

export const timelineDefinition = defineComponent({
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
  body: 'raw',
  render: renderTimeline,
})

export const stepsDefinition = defineComponent({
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
  body: 'raw',
  render: renderSteps,
})

export const compareDefinition = defineComponent({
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
  body: 'raw',
  render: renderCompare,
})

export const quoteDefinition = defineComponent({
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
  slots: ['text', 'author'],
  render: renderQuote,
})

export const tocDefinition = defineComponent({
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
  body: 'props',
  selfContained: true,
  render: renderToc,
})

export const structureDefinitions = [cardDefinition, timelineDefinition, stepsDefinition, compareDefinition, quoteDefinition, tocDefinition]

export const structureComponents: Record<string, (node: ComponentNode, ctx: RenderContext) => string> =
  renderersOf(structureDefinitions)

export { parseRows }
