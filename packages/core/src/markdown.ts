/**
 * Markdown → HTML 转换管线（unified / remark / rehype）+ 富组件编译。
 * 纯函数、无 DOM / Node 依赖，可同构。
 * 保留 GFM 表格/删除线/任务列表；允许内嵌 HTML（由下游 validator 负责安全校验）。
 * 渲染时会移除所有 `class` 属性 —— 输出完全依赖内联样式，不依赖任何 class 选择器。
 *
 * 组件语法由 `@stylewx/components` 解析：`:::card{title="…"}` … `:::`。
 */
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkRehype from 'remark-rehype'
import rehypeRaw from 'rehype-raw'
import rehypeStringify from 'rehype-stringify'
import {
  buildPalette,
  extractHeadings,
  parseComponents,
  renderNodes,
} from '@stylewx/components'
import type {
  ComponentDiagnostic,
  HeadingInfo,
  RenderContext,
  RenderNode,
} from '@stylewx/components'
import type { PaletteTokens, ComponentStyleOverrides, UserComponentDef } from '@stylewx/components'
import type { DecorationRule } from '@stylewx/theme'

interface HastLike {
  type?: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastLike[]
}

/** 把 decorations 的样式对象转成内联 style 字符串。 */
function decorationStyle(style: Record<string, string> | undefined): string | undefined {
  if (!style) return undefined
  const parts = Object.entries(style).map(([k, v]) => `${k}:${v}`)
  return parts.length ? parts.join(';') : undefined
}

/** 序号格式（对应 CSS counter 的几个常用 style）。 */
function formatCounter(n: number, kind: string): string {
  switch (kind) {
    case 'decimal-leading-zero':
      return String(n).padStart(2, '0')
    case 'lower-alpha':
      return String.fromCharCode(96 + ((n - 1) % 26) + 1)
    case 'upper-alpha':
      return String.fromCharCode(64 + ((n - 1) % 26) + 1)
    default:
      return String(n)
  }
}

/**
 * 把主题里的 `decorations` 注入为**真实元素**。
 *
 * 微信正文不支持 `::before` / `::after`（class 与伪元素都会被剔掉），所以 WeMD 一类主题里
 * 靠伪元素做的装饰在微信里会直接消失。这里改用真实 `<span>` 承载同样的文字与内联样式。
 * 序号（counter）按文档中出现顺序自增，等价于 CSS counter。
 */
export function rehypeDecorationsPlugin(decorations: DecorationRule[] = []) {
  return (tree: HastLike): void => {
    if (!decorations.length) return
    const counters: Record<string, number> = {}

    const makeSpan = (rule: DecorationRule, n: number): HastLike => {
      const text = rule.counter ? formatCounter(n, rule.counter) : (rule.text ?? '')
      const style = decorationStyle(rule.style)
      return {
        type: 'element',
        tagName: 'span',
        properties: style ? { style } : {},
        children: text ? [{ type: 'text', value: text }] : [],
      }
    }

    const walk = (node: HastLike): void => {
      if (node.type === 'element' && node.tagName && Array.isArray(node.children)) {
        const tag = node.tagName
        const before: DecorationRule[] = []
        const after: DecorationRule[] = []
        for (const rule of decorations) {
          if (rule.target !== tag) continue
          if (rule.position === 'after') after.push(rule)
          else before.push(rule)
        }
        if (before.length || after.length) {
          counters[tag] = (counters[tag] ?? 0) + 1
          const n = counters[tag]
          // 先快照children，避免把刚注入的 span 再走一遍
          const origin = node.children.slice()
          node.children = [
            ...before.map((r) => makeSpan(r, n)),
            ...origin,
            ...after.map((r) => makeSpan(r, n)),
          ]
          for (const child of origin) walk(child)
          return
        }
      }
      if (Array.isArray(node.children)) for (const child of node.children) walk(child)
    }

    walk(tree)
  }
}

/**
 * GFM 任务列表：remark-gfm 会产出 `<input type="checkbox" disabled>`，但微信会过滤 <input>。
 * 这里只替换 li.task-list-item 内的任务复选框，换成微信允许的内联 `<span>` 状态标记：
 * 勾选带 ✓、未勾选留空框，并用 data-swx-task 标明状态；普通列表项完全不动。
 */
const TASK_MARKER_STYLE = [
  'display:inline-block',
  'box-sizing:border-box',
  'width:1em',
  'height:1em',
  'line-height:1em',
  'text-align:center',
  'border:1px solid currentColor',
  'border-radius:3px',
  'margin-right:0.35em',
  'vertical-align:-0.12em',
  'font-size:0.9em',
  'font-weight:700',
].join(';')

function isTaskListItem(node: HastLike): boolean {
  if (node.type !== 'element' || node.tagName !== 'li') return false
  const cls = node.properties?.className
  if (Array.isArray(cls)) return cls.some((value) => value === 'task-list-item')
  if (typeof cls === 'string') return cls.split(/\s+/).includes('task-list-item')
  return false
}

function isCheckboxInput(node: HastLike): boolean {
  if (node.type !== 'element' || node.tagName !== 'input') return false
  const type = node.properties?.type
  return typeof type === 'string' && type.toLowerCase() === 'checkbox'
}

export function rehypeTaskListPlugin() {
  return (tree: HastLike): void => {
    const walk = (node: HastLike, inTaskItem: boolean): void => {
      const taskItem = node.type === 'element' && node.tagName === 'li' ? isTaskListItem(node) : inTaskItem
      if (taskItem && isCheckboxInput(node)) {
        const props = node.properties ?? {}
        const checked = 'checked' in props && props.checked !== false && props.checked !== 'false'
        Object.assign(node, {
          type: 'element',
          tagName: 'span',
          properties: {
            'data-swx-task': checked ? 'checked' : 'unchecked',
            style: TASK_MARKER_STYLE,
          },
          children: checked ? [{ type: 'text', value: '✓' }] : [],
        })
        return
      }
      if (Array.isArray(node.children)) for (const child of node.children) walk(child, taskItem)
    }
    walk(tree, false)
  }
}

/** 递归移除所有节点上的 className（去除 language-* 等，避免任何 class 依赖）。 */
function stripClassNames(node: HastLike): void {
  if (node.properties && 'className' in node.properties) {
    delete node.properties.className
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) stripClassNames(child)
  }
}

function rehypeRemoveClassPlugin() {
  return (tree: HastLike): void => {
    stripClassNames(tree)
  }
}

/**
 * 容错：把「#后直接跟非空格」的行规范成合法 ATX 标题。
 * CommonMark 要求 `## 标题`（# 后要有空格）才算标题；但中文公众号写作常写 `##标题`（无空格），
 * 未规范时会被当成普通段落。这里在解析前把 `#{1,6}` 后紧跟非空格的字符前补一个空格，
 * 使其成为合法标题。跳过 ``` / ~~~ 代码围栏与缩进代码，避免误伤代码。
 */
export function normalizeNoSpaceAtxHeadings(markdown: string): string {
  const lines = markdown.split(/\r?\n/)
  let inFence = false
  return lines
    .map((line) => {
      // 代码围栏（``` 或 ~~~，最多 3 空格缩进）：围栏行切换状态，围栏内原样保留
      if (/^\s{0,3}(```|~~~)/.test(line)) {
        inFence = !inFence
        return line
      }
      if (inFence) return line
      // 有前置空格的缩进代码 / 其它块不处理（ATX 标题不能缩进）
      if (/^(\s|\t)/.test(line)) return line
      // 在 `#` 与首个非空格、非#字符之间补空格 -> 合法 ATX 标题；已有空格 / 纯# / 超长#串不受影响
      return line.replace(/^(#{1,6})([^\s#])/, '$1 $2')
    })
    .join('\n')
}

/**
 * 把 `^x^` 转成 <sup>x</sup>（上标）、`~x~` 转成 <sub>x</sub>（下标）。
 * 跳过代码围栏与行内代码，避免破坏代码；`~~` 删除线用单臂负断言保护，不与下标冲突。
 */
export function preprocessSuperSub(markdown: string): string {
  const lines = markdown.split('\n')
  let inFence = false
  return lines
    .map((line) => {
      if (/^\s{0,3}(```|~~~)/.test(line)) {
        inFence = !inFence
        return line
      }
      if (inFence) return line
      // 保护行内代码 `...`，避免把代码里的 ^ / ~ 误判
      const codes: string[] = []
      const guarded = line.replace(/`[^`]+`/g, (m) => {
        codes.push(m)
        return '\u0000' + (codes.length - 1) + '\u0000'
      })
      const conv = guarded
        .replace(/\^([^\^\u0000]+)\^/g, (_m, t) => `<sup>${t}</sup>`)
        .replace(/(?<!~)~([^\n~\u0000]+)~(?!~)/g, (_m, t) => `<sub>${t}</sub>`)
      return conv.replace(/\u0000(\d+)\u0000/g, (_m, i) => codes[+i] ?? '')
    })
    .join('\n')
}

/** 警告框类型 → 颜色（背景 / 左边框 / 标题色）。保留给旧调用方。 */
export const CALLOUT_TYPES: Record<string, { bg: string; border: string; title: string }> = {
  info: { bg: '#eef6ff', border: '#409eff', title: '#337ecc' },
  tip: { bg: '#f2fbef', border: '#67c23a', title: '#529b2e' },
  important: { bg: '#fdf6ec', border: '#e6a23c', title: '#b88230' },
  warning: { bg: '#fef0f0', border: '#f56c6c', title: '#c45656' },
  note: { bg: '#f4f0fe', border: '#9b6df2', title: '#8250df' },
}

/**
 * 把 `:::类型 标题\n内容\n:::` 转成带内联样式的彩色警告框。
 * @deprecated 已由 `@stylewx/components` 的 callout 组件接管（`:::callout` 或 `:::warning`）。
 * 保留该导出仅为兼容旧调用方；主管线不再调用它。
 */
export function preprocessCallouts(markdown: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return markdown.replace(
    /:::\s*(info|tip|important|warning|note)\b[ \t]*([^\n]*)\n([\s\S]*?)\n:::/g,
    (_m, type, title, inner) => {
      const s = CALLOUT_TYPES[type] || { bg: '#eef6ff', border: '#409eff', title: '#337ecc' }
      const t = title.trim() || type
      const innerHtml = markdownToHtml(inner.trim())
      return (
        `<section style="background:${s.bg};border-left:4px solid ${s.border};padding:12px 16px;border-radius:8px;margin:14px 0">` +
        `<section style="font-weight:600;font-size:14px;color:${s.title};margin-bottom:6px">${esc(t)}</section>` +
        `<section style="font-size:13.5px;color:#333;line-height:1.7">${innerHtml}</section>` +
        '</section>'
      )
    },
  )
}

/** 默认配色：未传主题时组件使用（与 tech-minimal 同一套：石板灰墨 + 工程绿）。 */
const DEFAULT_TOKENS: PaletteTokens = {
  primaryColor: '#047857',
  textColor: '#1e293b',
  fontSize: '15px',
  lineHeight: 1.75,
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  spacing: { block: '16px' },
}

export interface MarkdownRenderOptions {
  /** 主题 tokens（决定组件配色）。缺省使用中性蓝默认配色。 */
  theme?: PaletteTokens
  /** 组件级样式覆盖（theme.components）。 */
  componentStyles?: ComponentStyleOverrides
  /** 用户自定义组件（本地组件库）。 */
  userComponents?: Record<string, UserComponentDef>
  /** 伪元素装饰的真实元素等价物（theme.decorations）。 */
  decorations?: DecorationRule[]
  /** 组件渲染诊断回调（未知组件、缺参数等）。 */
  onDiagnostic?: (diagnostic: ComponentDiagnostic) => void
}

/** 一次正文编译的结果：组件树、标题、诊断与 HTML 来自同一轮解析。 */
export interface MarkdownCompilation {
  /** Markdown 片段转成的 HTML（不含根容器与主题内联）。 */
  html: string
  /** 解析一次的组件/Markdown 节点树；调用方只读复用。 */
  nodes: RenderNode[]
  /** 本轮渲染收集到的组件诊断。 */
  diagnostics: ComponentDiagnostic[]
  /** 文档标题（供 toc 等组件使用）。 */
  headings: HeadingInfo[]
}

/** 纯 Markdown 段落的渲染（不含组件解析），供组件内部递归调用。 */
export function renderMarkdownSegment(markdown: string, decorations: DecorationRule[] = []): string {
  const normalized = preprocessSuperSub(normalizeNoSpaceAtxHeadings(markdown))
  const file = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeTaskListPlugin)
    .use(rehypeDecorationsPlugin, decorations)
    .use(rehypeRemoveClassPlugin)
    .use(rehypeStringify)
    .processSync(normalized)
  return String(file)
}

/** 扫描全文标题（供 toc 组件）。 */
export function collectHeadings(markdown: string): HeadingInfo[] {
  return extractHeadings(markdown)
}

/**
 * 编译 Markdown 片段：只解析一次组件树，再基于同一棵树渲染 HTML 并收集诊断。
 * 支持富组件：`:::card{title="…"}` … `:::`（可嵌套，外层用更多冒号）。
 * @param markdown 文章 Markdown
 * @param options 主题 tokens 与诊断回调
 */
export function compileMarkdownBody(
  markdown: string,
  options: MarkdownRenderOptions = {},
): MarkdownCompilation {
  const nodes = parseComponents(markdown)
  const diagnostics: ComponentDiagnostic[] = []
  const headings = collectHeadings(markdown)
  const ctx: RenderContext = {
    renderMarkdown: renderMarkdownSegment,
    renderChildren: () => '',
    slot: (name: string) => (ctx.slotEnabled ? ` data-swx-slot="${name}"` : ''),
    componentStyles: options.componentStyles,
    userComponents: options.userComponents,
    palette: buildPalette(options.theme ?? DEFAULT_TOKENS),
    headings,
    diagnostics,
  }
  // 注入递归渲染能力（含嵌套组件），避免 components ↔ core 的循环依赖。
  ctx.renderChildren = (node) => renderNodes(node.children, ctx)
  // 组件正文（:::card 内部等）同样走装饰注入，保持与主文档一致。
  const decorations = options.decorations ?? []
  ctx.renderMarkdown = (md: string) => renderMarkdownSegment(md, decorations)
  const html = renderNodes(nodes, ctx)
  if (options.onDiagnostic) for (const d of diagnostics) options.onDiagnostic(d)
  return { html, nodes, diagnostics, headings }
}

/**
 * 把 Markdown 字符串转换为 HTML 片段（不含根容器）。
 * 支持富组件：`:::card{title="…"}` … `:::`（可嵌套，外层用更多冒号）。
 * @param markdown 文章 Markdown
 * @param options 主题 tokens 与诊断回调
 * @returns HTML 字符串，例如 `<h1>…</h1><p>…</p>`
 */
export function markdownToHtml(markdown: string, options: MarkdownRenderOptions = {}): string {
  return compileMarkdownBody(markdown, options).html
}
