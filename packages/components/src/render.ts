/**
 * 组件分发与渲染。
 */
import { mediaComponents } from './components/media.js'
import { videoComponents } from './components/video.js'
import { musicComponents } from './components/music.js'
import { searchComponents } from './components/search.js'
import { structureComponents } from './components/structure.js'
import { decorComponents } from './components/decor.js'
import { interactiveComponents } from './components/interactive.js'
import { articleComponents } from './components/article.js'
import { mermaidComponents } from './components/mermaid.js'
import { posterComponents } from './components/poster.js'
import { parseComponents } from './parse.js'
import { COMPONENT_CATALOG } from './catalog.js'
import { escapeAttr } from './style.js'
import { ALL_SLOT, ROOT_SLOT, applyComponentStyles } from './overrides.js'
import { renderUserComponent } from './user-component.js'
import type { ComponentNode, ComponentRenderer, HeadingInfo, RenderContext, RenderNode } from './types.js'

/** 全部已注册组件。 */
export const COMPONENT_RENDERERS: Record<string, ComponentRenderer> = {
  ...mediaComponents,
  ...videoComponents,
  ...musicComponents,
  ...searchComponents,
  ...structureComponents,
  ...decorComponents,
  ...interactiveComponents,
  ...articleComponents,
  ...mermaidComponents,
  ...posterComponents,
}

/**
 * 旧语法别名 → 规范组件名。
 *
 * 别名与规范名共用同一个渲染器，所以**参数表也取规范名那份**：
 * `:::warning{type="warn"}` 的合法参数就是 callout 的。
 */
export const COMPONENT_ALIASES: Record<string, string> = {
  info: 'callout',
  tip: 'callout',
  important: 'callout',
  warning: 'callout',
  danger: 'callout',
  success: 'callout',
  note: 'callout',
  follow: 'end-card',
}

/** 已注册的组件名（不含别名）。 */
export const COMPONENT_NAMES: string[] = [
  ...Object.keys(mediaComponents),
  ...Object.keys(videoComponents),
  ...Object.keys(musicComponents),
  ...Object.keys(searchComponents),
  ...Object.keys(structureComponents),
  ...Object.keys(decorComponents).filter((n) => !(n in COMPONENT_ALIASES)),
  ...Object.keys(interactiveComponents),
  ...Object.keys(articleComponents).filter((n) => !(n in COMPONENT_ALIASES)),
  ...Object.keys(mermaidComponents),
  ...Object.keys(posterComponents),
]

/**
 * 实例级样式覆盖（见 `overrides.ts`）：任何组件都能写 `style="a:b;c:d"`，不是「未知参数」。
 *
 * 注意 `:::divider{style="wave"}` 是**两用**的：它同时是 divider 自己的「线型」参数
 * （见 `components/decor.ts` 的 renderDivider）。所以这里一律放行，不区分组件。
 */
const INSTANCE_STYLE_PROP = 'style'

/** 内置组件的合法参数名（来自 `catalog.ts`，唯一事实来源）。首次使用时建表。 */
let catalogPropNames: Map<string, string[]> | undefined

function propNamesFromCatalog(name: string): string[] | undefined {
  if (!catalogPropNames) {
    catalogPropNames = new Map()
    for (const spec of COMPONENT_CATALOG) {
      if (spec.props?.length) catalogPropNames.set(spec.name, spec.props.map((p) => p.name))
    }
  }
  return catalogPropNames.get(COMPONENT_ALIASES[name] ?? name)
}

/**
 * 诊断「写了不存在的参数」—— 这类错误**本来是完全静默的**：
 * 参数名写错（`textPad` 被解析成 `textpad`）或把布尔旗标当参数写（`:::fold{height}`
 * 变成 `height="true"`）都不会报错、不拦发布，只是没效果。人看不出来，agent 也看不出来。
 *
 * 三条**不报**的边界（报错了闸门就成了噪音，人会把整条诊断忽略掉）：
 * 1. `style` —— 实例级样式覆盖，任何组件都合法；
 * 2. 自定义组件 —— props 来自组件定义，不归 catalog 管（`user-component.ts` 已按模板反向诊断）；
 * 3. 别名 / 旧写法 —— 取规范名的参数表（见 `COMPONENT_ALIASES`）。
 *
 * 只诊断、不猜：不写「你是不是想写 xxx」这种模糊纠正，只把合法参数名原样列出来。
 */
function reportUnknownProps(node: ComponentNode, ctx: RenderContext): void {
  const legal = propNamesFromCatalog(node.name)
  // 目录里没有该组件的参数表（未登记 / 别名未覆盖）→ 不猜，也不报
  if (!legal) return
  const allowed = new Set(legal)
  for (const key of Object.keys(node.props)) {
    if (key === INSTANCE_STYLE_PROP || allowed.has(key)) continue
    ctx.diagnostics.push({
      level: 'warning',
      component: node.name,
      message:
        `:::${node.name} 的参数「${key}」不存在，已忽略（不影响其余渲染）。` +
        `合法参数：${legal.join(' / ')}。` +
        '参数名一律小写，多个词用连字符（如 caption-position、text-pad）。',
      line: node.line,
    })
  }
}

/** 正文按原始文本保存的组件：结构化正文（`- 时间 | 内容`、表格、图片行）从 DOM 还原会失真。 */
const RAW_BODY = new Set(['image', 'gallery', 'image-card', 'carousel', 'hscroll', 'vtext', 'fold', 'hero', 'timeline', 'steps', 'compare', 'reveal', 'mermaid'])
/** 不使用正文、仅靠 props 的组件。 */
const PROPS_ONLY = new Set(['divider', 'section-title', 'toc', 'progress', 'pulse', 'cover', 'badge', 'video', 'music', 'search'])

/** props → URL 编码串（写进 data-swx-props，导入时精确还原）。 */
function encodeProps(props: Record<string, string>): string {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(props)) if (v !== "") params.set(k, v)
  return params.toString()
}

/**
 * 给组件根元素写入机器可读标记，供 HTML 导入时精确还原为 ::: 指令。
 * 实测微信 draft/add → draft/get 会完整保留 data-* 属性（含 SVG 元素），因此发布后的文章同样可回导。
 */
function markerAttrs(node: ComponentNode, isUserComponent = false): string {
  const useSrc = isUserComponent || RAW_BODY.has(node.name) || PROPS_ONLY.has(node.name)
  let attrs = ` data-swx="${escapeAttr(node.name)}"`
  const propsEnc = encodeProps(node.props)
  if (propsEnc) attrs += ` data-swx-props="${escapeAttr(propsEnc)}"`
  const body = node.body.trim()
  if (useSrc && body) attrs += ` data-swx-src="${escapeAttr(body)}"`
  return attrs
}

/**
 * 找到开标签的结尾 `>` 的下标（**跳过引号内的 `>`**）。
 *
 * 为什么不能直接 `indexOf('>')`：`escapeAttr` 刻意不转义 `>`（带引号的属性值里它合法），
 * 所以属性值里会出现裸 `>`（例如 `data-swx-music-source` 存的就是一整段
 * `<mp-common-clmusic …></mp-common-clmusic>` 标签）。用 `indexOf('>')` 会在属性值中间
 * 就截断，把后续属性全写进那个属性的值里 —— 渲染产物出现一段泄漏的可见文本。
 * 这是 AGENTS.md 铁律⑨ 的第一个真实受害者（普通属性值里出现 `>` 的概率很低，
 * 音乐组件第一次把整段 HTML 当属性值存才踩到）。
 */
function findOpenTagEnd(body: string): number {
  let quote = ''
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]
    if (quote) {
      if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '>') {
      return i
    }
  }
  return -1
}

/** 把标记注入到渲染结果的第一个元素开标签里。 */
function injectMarker(html: string, node: ComponentNode, isUserComponent = false): string {
  const leading = html.length - html.trimStart().length
  const body = html.slice(leading)
  if (!body.startsWith("<") || body.startsWith("<!")) return html
  const end = findOpenTagEnd(body)
  if (end === -1) return html
  const open = body.slice(0, end)
  const rest = body.slice(end)
  const attrs = markerAttrs(node, isUserComponent)
  const patched = open.endsWith("/") ? `${open.slice(0, -1)}${attrs} /${rest}` : `${open}${attrs}${rest}`
  return html.slice(0, leading) + patched
}

/** 不消费正文的自包含组件：若被写入正文，多半是漏写闭合 `:::`，给出诊断。 */
const SELF_CONTAINED = new Set(['toc', 'divider', 'section-title', 'badge', 'progress', 'pulse', 'cover'])

/** 渲染单个组件节点。 */
export function renderComponent(node: ComponentNode, ctx: RenderContext): string {
  const builtin = COMPONENT_RENDERERS[node.name]
  const userDef = builtin ? undefined : ctx.userComponents?.[node.name]
  const renderer = builtin
  if (renderer && SELF_CONTAINED.has(node.name) && node.body.trim()) {
    ctx.diagnostics.push({
      level: 'warning',
      component: node.name,
      message: `组件 :::${node.name} 不接受正文，已忽略其正文。请检查是否漏写闭合的 ::: ，或改用 props 传参。`,
      line: node.line,
    })
  }
  if (!renderer && !userDef) {
    ctx.diagnostics.push({
      level: 'warning',
      component: node.name,
      message: `未知组件「${node.name}」，已按普通 Markdown 渲染其正文。可用组件见 list_components（含你的自定义组件）。`,
      line: node.line,
    })
    return ctx.renderMarkdown(node.body)
  }
  // 只对内置组件查参数表：自定义组件的 props 归组件定义管（见函数注释）
  if (renderer) reportUnknownProps(node, ctx)

  const overrides = ctx.componentStyles?.[node.name]
  // 只有存在覆盖时才开启部位标记，未使用时输出与之前完全一致
  const prevSlotEnabled = ctx.slotEnabled
  ctx.slotEnabled = Boolean(overrides) && Boolean(renderer)
  let raw: string
  try {
    raw = renderer
      ? renderer(node, ctx)
      : renderUserComponent(userDef as never, node, ctx, ctx.renderChildren(node)).html
  } finally {
    ctx.slotEnabled = prevSlotEnabled
  }

  const { html, appliedSlots } = applyComponentStyles(raw, overrides, node.props.style)

  // 诊断：主题里写了某个部位，但组件没有这个部位 → 明确告知，避免静默失效
  if (overrides) {
    for (const key of Object.keys(overrides)) {
      if (key === ROOT_SLOT || key === ALL_SLOT) continue
      if (appliedSlots.includes(key)) continue
      ctx.diagnostics.push({
        level: 'warning',
        component: node.name,
        message: `主题里为 :::${node.name} 配置了「${key}」部位，但该组件没有这个部位，覆盖未生效。可用部位见 list_components。`,
        line: node.line,
      })
    }
  }

  return injectMarker(html, node, Boolean(userDef))
}

/** 渲染节点序列。 */
export function renderNodes(nodes: RenderNode[], ctx: RenderContext): string {
  return nodes
    .map((node) => (node.type === 'markdown' ? ctx.renderMarkdown(node.value) : renderComponent(node, ctx)))
    .join('\n')
}

/**
 * 渲染整篇文档：解析组件指令 → 逐节点渲染。
 * @param markdown 原始 Markdown
 * @param ctx 渲染上下文（由 core 注入 Markdown 渲染器与主题配色）
 */
export function renderDocument(markdown: string, ctx: RenderContext): string {
  const nodes = parseComponents(markdown)
  return renderNodes(nodes, ctx)
}

/** 从 Markdown 中提取标题（供 toc 组件使用），跳过代码围栏。 */
export function extractHeadings(markdown: string): HeadingInfo[] {
  const out: HeadingInfo[] = []
  let inFence = false
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s{0,3}(```|~~~)/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (m) {
      out.push({ level: (m[1] as string).length, text: (m[2] as string).trim() })
    }
  }
  return out
}
