/**
 * 图片类组件：image / gallery / image-card / carousel。
 * 图片 URL 保持原样输出，发布时由 publisher 统一搬运到微信素材库。
 */
import { defineComponent, renderersOf } from '../definition.js'
import { escapeAttr, escapeHtml, css, prop, boolProp, lengthOf, numProp, ratioOf } from '../style.js'
import { scrim } from '../palette.js'
import { svgAnimate, svgRoot } from '../svg.js'
import { truncateEm } from '../text.js'
import type { ComponentNode, RenderContext } from '../types.js'

export interface ImageItem {
  src: string
  alt: string
  caption: string
}

const IMAGE_RE = /!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+["']([^"']*)["'])?\s*\)/g

/** 从 Markdown 文本中提取图片列表。 */
export function parseImages(markdown: string): ImageItem[] {
  const items: ImageItem[] = []
  IMAGE_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = IMAGE_RE.exec(markdown)) !== null) {
    items.push({
      src: m[2] as string,
      alt: m[1] ?? '',
      caption: m[3] ?? '',
    })
  }
  return items
}

/** 正文里没有图片时，把组件正文按 Markdown 渲染，避免内容丢失。 */
function fallback(node: ComponentNode, ctx: RenderContext): string {
  return ctx.renderChildren(node)
}

/** 单图 + 图注。 */
function renderImage(node: ComponentNode, ctx: RenderContext): string {
  const p = node.props
  const src = prop(p, 'src') || parseImages(node.body)[0]?.src || ''
  if (!src) return fallback(node, ctx)

  const palette = ctx.palette
  const caption = prop(p, 'caption') || parseImages(node.body)[0]?.caption || ''
  const alt = prop(p, 'alt', caption)
  const rounded = boolProp(p, 'rounded', true)
  const shadow = boolProp(p, 'shadow', false)
  const href = prop(p, 'href')
  const barTone = prop(p, 'tone', 'primary')
  const width = prop(p, 'width', 'full')
  const overlay = prop(p, 'caption-position', prop(p, 'position', 'bar')) === 'overlay'
  /**
   * 下外边距（`gap`）：以前写死成 `spacing.block`（16px），拼贴列里因此永远留一条列底色。
   * 当时的绕法是把列底色设成和截图纸色一样（≈245,243,237）把它藏掉 —— 那是巧合，不是设计（REPORT §2 ④）。
   * 退化：不给 → 仍然是主题块间距，与加参数之前逐字一致。
   *
   * 尺寸走 `lengthOf()`（`24` / `24px` 都收，`24` 补成 `24px`）—— 裸数字拼进 `margin` 是无效声明。
   * 但 `0` 是**有效值**（它正是「贴死」那个写法），所以不能直接用 `lengthOf()`（它把 `0` 当「没给」）。
   */
  const gapRaw = prop(p, 'gap').trim()
  const gap =
    gapRaw === '' ? palette.blockGap : gapRaw === '0' ? '0' : (lengthOf(gapRaw) ?? palette.blockGap)

  /**
   * 比例（`aspect="9/16"`）：海报的节奏由图片比例决定。
   *
   * 实现路线选了 **A：`<img>` + `aspect-ratio` + `object-fit`**，不是背景图（B）。
   * 两条都实测过（v5 probe，§35.16 ②）：
   * - A 保留 `alt` 与微信的**点击看大图**（img 才有），代价是`object-fit` 一旦被丢掉，
   *   图会被**拉变形**（失败信号很具体：人变胖/变瘦）；
   * - B 不依赖 `object-fit`，但会丢 `alt` 与点击预览，而且 `background-image` 里的 URL
   *   必须额外走 relocate 搬运 —— 搬不到就是**整块不显示**（比变形更难发现）。
   *
   * 真机：**Android 已验**（单机单次，2026-11-30，§35.17）——9:16 下 900×1100 的原图**被裁**、不是压扁；iOS 未验。
   *
   * 退化：不给 `aspect` → 一行比例声明都不输出，行为与加这个参数之前完全一致。
   */
  const aspectRaw = prop(p, 'aspect')
  const aspect = ratioOf(aspectRaw)
  if (aspectRaw && !aspect) {
    ctx.diagnostics.push({
      level: 'warning',
      component: 'image',
      message: `比例「${aspectRaw}」无法解析（收 9/16、16:9、1 这类），已忽略比例、按原图排版。`,
    })
  }
  const fitRaw = prop(p, 'fit', 'cover').toLowerCase()
  const fit = fitRaw === 'contain' ? 'contain' : 'cover'

  /**
   * `gap` 是**显式给了**的么（空串 = 没给）。
   *
   * 显式给了就得连图自己的下外边距一起接管：主题的 `img { margin: 0 auto 16px }` 会被 juice 内联到
   * `<img>` 上，而组件包层没有 padding / border，那 16px 会**从包层底部塌出去** ——
   * 只改包层外边距等于没改，图下仍然留着那条列底色（本地实测：A 与 B 两种写法量到的高度完全相同）。
   * 没给 gap 时一条声明都不加，旧产物逐字节不变。
   */
  const gapGiven = prop(p, 'gap') !== ''

  const imgStyle = css({
    width: '100%',
    display: 'block',
    // 主题的 `img {}` 可能带描边/内边距（例如 bauhaus 的 3px 黑框）：内容盒下
    // width:100% 会再叠上边框宽度，图片于是比正文宽 6px，手机上就是横向滚动。
    'box-sizing': 'border-box',
    'border-radius': rounded ? palette.radius : '0',
    'box-shadow': shadow ? `0 8px 24px ${scrim(palette.primary, 0.18)}` : undefined,
    'object-fit': fit || undefined,
    // 比例声明只在显式给了 aspect 时出现（与 :::screen{aspect} 同一条属性，Android 已验能生效）。
    'aspect-ratio': aspect || undefined,
    // 只归零下边距，不动四边（主题给的左右 auto / 上边距保持原样）。
    'margin-bottom': gapGiven ? '0' : undefined,
  })

  const img = `<img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}"${ctx.slot('img')} style="${imgStyle}"/>`
  const linked = href ? `<a href="${escapeAttr(href)}">${img}</a>` : img

  const captionHtml = caption
    ? overlay
      ? `<section${ctx.slot('caption')} style="${css({
          'background-color': barTone === 'dark' ? '#22262b' : palette.cardBg,
          color: barTone === 'dark' ? '#ffffff' : palette.muted,
          'font-size': '12.5px',
          'line-height': '1.6',
          padding: '7px 12px',
          'border-radius': `0 0 ${palette.radius} ${palette.radius}`,
        })}">${escapeHtml(caption)}</section>`
      : `<section${ctx.slot('caption')} style="${css({
          'font-size': '12.5px',
          color: palette.weak,
          'text-align': 'center',
          'line-height': '1.6',
          'margin-top': '7px',
        })}">${escapeHtml(caption)}</section>`
    : ''

  const outerStyle = css({
    margin: `0 0 ${gap}`,
    width: width === 'full' ? undefined : width === 'inset' ? '86%' : width,
    'margin-left': width === 'inset' ? 'auto' : undefined,
    'margin-right': width === 'inset' ? 'auto' : undefined,
    overflow: overlay ? 'hidden' : undefined,
    'border-radius': overlay && rounded ? palette.radius : undefined,
  })

  return `<section style="${outerStyle}">${linked}${captionHtml}</section>`
}

/** 多图网格。 */
function renderGallery(node: ComponentNode, ctx: RenderContext): string {
  const images = parseImages(node.body)
  if (images.length === 0) return fallback(node, ctx)

  const palette = ctx.palette
  const p = node.props
  const cols = Math.max(1, Math.min(4, numProp(p, 'cols', images.length >= 3 ? 3 : 2)))
  const gap = prop(p, 'gap', '2%')
  const caption = prop(p, 'caption')
  const showCaption = boolProp(p, 'show-caption', true)
  const itemWidth = `${(100 - 2 * (cols - 1)) / cols}%`

  const items = images
    .map((img) => {
      const cap = showCaption && (img.caption || img.alt)
        ? `<section style="${css({
            'font-size': '11.5px',
            color: palette.weak,
            'text-align': 'center',
            'line-height': '1.5',
            'margin-top': '4px',
          })}">${escapeHtml(truncateEm(img.caption || img.alt, cols >= 3 ? 8 : 14))}</section>`
        : ''
      return (
        `<section style="${css({ width: itemWidth })}">` +
        `<img src="${escapeAttr(img.src)}" alt="${escapeAttr(img.alt)}" style="${css({
          width: '100%',
          display: 'block',
          'box-sizing': 'border-box',
          'border-radius': palette.radiusSm,
          'object-fit': 'cover',
        })}"/>${cap}</section>`
      )
    })
    .join('')

  const wrapper = `<section style="${css({ display: 'flex', 'flex-wrap': 'wrap', gap })}">${items}</section>`
  const captionHtml = caption
    ? `<section style="${css({
        'font-size': '12.5px',
        color: palette.weak,
        'text-align': 'center',
        'margin-top': '8px',
      })}">${escapeHtml(caption)}</section>`
    : ''

  return `<section style="${css({ margin: `0 0 ${palette.blockGap}` })}">${wrapper}${captionHtml}</section>`
}

/** 图文卡片（左图右文 / 上图下文）。 */
function renderImageCard(node: ComponentNode, ctx: RenderContext): string {
  const p = node.props
  const image = parseImages(node.body)[0]
  const src = prop(p, 'src') || image?.src || ''
  if (!src) return fallback(node, ctx)

  const palette = ctx.palette
  const layout = prop(p, 'layout', 'left')
  const title = prop(p, 'title')
  const desc = prop(p, 'desc') || prop(p, 'description')
  const href = prop(p, 'href')
  const isLeft = layout !== 'top'

  const imgStyle = css({
    width: isLeft ? '38%' : '100%',
    height: isLeft ? '100%' : 'auto',
    'min-height': isLeft ? '92px' : undefined,
    display: 'block',
    'box-sizing': 'border-box',
    'object-fit': 'cover',
    'border-radius': isLeft ? `${palette.radius} 0 0 ${palette.radius}` : `${palette.radius} ${palette.radius} 0 0`,
    'flex-shrink': 0,
  })

  const textStyle = css({
    flex: 1,
    padding: isLeft ? '12px 14px' : '12px 14px 14px',
    'min-width': 0,
  })

  const body = [
    title
      ? `<section style="${css({
          'font-size': '15px',
          'font-weight': '600',
          color: palette.text,
          'line-height': '1.4',
          'margin-bottom': desc ? '6px' : '0',
        })}">${escapeHtml(title)}</section>`
      : '',
    desc
      ? `<section style="${css({
          'font-size': '13px',
          color: palette.muted,
          'line-height': '1.65',
        })}">${escapeHtml(desc)}</section>`
      : '',
  ].join('')

  const inner =
    `<section style="${css({
      display: 'flex',
      'flex-direction': isLeft ? 'row' : 'column',
      'align-items': isLeft ? 'stretch' : undefined,
      'background-color': palette.cardBg,
      'border': `1px solid ${palette.cardBorder}`,
      'border-radius': palette.radius,
      overflow: 'hidden',
    })}">` +
    `<img src="${escapeAttr(src)}" alt="${escapeAttr(image?.alt ?? title)}" style="${imgStyle}"/>` +
    `<section style="${textStyle}">${body}</section></section>`

  const content = href ? `<a href="${escapeAttr(href)}" style="text-decoration:none">${inner}</a>` : inner
  return `<section style="${css({ margin: `0 0 ${palette.blockGap}` })}">${content}</section>`
}

/**
 * 自动轮播：SVG `<image>` 叠加 + 错峰 opacity 动画。
 * 微信会剥离 id/position，因此这里完全依赖 SVG 的绘制顺序与 SMIL。
 */
function renderCarousel(node: ComponentNode, ctx: RenderContext): string {
  const images = parseImages(node.body)
  if (images.length === 0) return fallback(node, ctx)

  const palette = ctx.palette
  const p = node.props
  const height = Math.max(80, numProp(p, 'height', 200))
  const interval = Math.max(1.5, numProp(p, 'interval', 3))
  const count = images.length
  const dur = `${(interval * count).toFixed(2)}s`
  const step = 1 / count
  const fade = Math.min(0.08, step / 4)

  const frames = images
    .map((img, i) => {
      const start = i * step
      const end = (i + 1) * step
      const values: number[] = []
      const times: number[] = []
      // 每帧在 [start, end) 内可见，其余时间淡出
      times.push(0, Math.max(0, start - fade), start, Math.max(start, end - fade), Math.min(1, end), 1)
      values.push(i === 0 ? 1 : 0, i === 0 ? 1 : 0, 1, 1, 0, 0)
      // 简化：第一帧在开头可见，其余帧只在自己时段可见
      const keyTimes = [0, start > 0 ? start - fade : 0, start, Math.max(start, end - fade), end, 1]
      const normalized = keyTimes.map((t) => Number(Math.max(0, Math.min(1, t)).toFixed(4)))
      // 保证严格递增
      for (let k = 1; k < normalized.length; k += 1) {
        if ((normalized[k] as number) <= (normalized[k - 1] as number)) {
          normalized[k] = Math.min(1, (normalized[k - 1] as number) + 0.0001)
        }
      }
      return (
        `<image href="${escapeAttr(img.src)}" x="0" y="0" width="320" height="${height}"` +
        ` preserveAspectRatio="xMidYMid slice">` +
        svgAnimate({
          attributeName: 'opacity',
          values: values.join(';'),
          keyTimes: normalized.join(';'),
          dur,
          repeatCount: 'indefinite',
        }) +
        `</image>`
      )
    })
    .join('')

  // 底部指示点：依次高亮
  const dots = images
    .map((_, i) => {
      const start = i * step
      const end = (i + 1) * step
      const times = [0, start, Math.max(start, end - 0.001), Math.min(1, end), 1]
        .map((t) => Number(Math.max(0, Math.min(1, t)).toFixed(4)))
      for (let k = 1; k < times.length; k += 1) {
        if ((times[k] as number) <= (times[k - 1] as number)) times[k] = Math.min(1, (times[k - 1] as number) + 0.0001)
      }
      return (
        `<circle cx="${160 - (count - 1) * 7 + i * 14}" cy="${height - 14}" r="3.5" fill="#ffffff" opacity="0.5">` +
        svgAnimate({
          attributeName: 'opacity',
          values: '0.5;0.5;1;1;0.5',
          keyTimes: times.join(';'),
          dur,
          repeatCount: 'indefinite',
        }) +
        `</circle>`
      )
    })
    .join('')

  const overlay = `<rect x="0" y="${height - 34}" width="320" height="34" fill="${scrim('#000000', 0.28)}"/>`
  const caption = prop(p, 'caption')
  const captionHtml = caption
    ? `<section style="${css({
        'font-size': '12.5px',
        color: palette.weak,
        'text-align': 'center',
        'margin-top': '7px',
      })}">${escapeHtml(caption)}</section>`
    : ''

  const svg = svgRoot({
    viewBox: `0 0 320 ${height}`,
    children: frames + overlay + dots,
    style: { 'border-radius': palette.radius, overflow: 'hidden' },
  })

  return `<section style="${css({ margin: `0 0 ${palette.blockGap}` })}">${svg}${captionHtml}</section>`
}

export const imageDefinition = defineComponent({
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
  slots: ['img', 'caption'],
  body: 'raw',
  render: renderImage,
})

export const galleryDefinition = defineComponent({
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
  body: 'raw',
  render: renderGallery,
})

export const imageCardDefinition = defineComponent({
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
  body: 'raw',
  render: renderImageCard,
})

export const carouselDefinition = defineComponent({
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
  body: 'raw',
  render: renderCarousel,
})

export const mediaDefinitions = [imageDefinition, galleryDefinition, imageCardDefinition, carouselDefinition]

export const mediaComponents: Record<string, (node: ComponentNode, ctx: RenderContext) => string> =
  renderersOf(mediaDefinitions)
