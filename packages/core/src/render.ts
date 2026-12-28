/**
 * 无头排版内核：Markdown → 微信兼容的内联样式 HTML。
 * 组合 unified/remark/rehype 渲染与 juice 内联，纯函数、无 DOM / Node 独有 API。
 */
import juice from 'juice'
import {
  compileRootBaseStyle,
  compileThemeToCss,
  validateTheme,
} from '@stylewx/theme'
import type { Theme, ThemeIssue } from '@stylewx/theme'
import { compileMarkdownBody } from './markdown.js'
import type { ComponentDiagnostic, RenderNode, UserComponentDef } from '@stylewx/components'

export interface RenderResult {
  /** 最终可直接粘贴进微信公众号的 HTML：全部样式已内联，无 <style>/<link>/class 依赖。 */
  html: string
  /** 实际使用的主题（已通过 schema + 微信白名单校验）。 */
  theme: Theme
  /** 组件渲染诊断（未知组件、缺参数等）。 */
  diagnostics?: ComponentDiagnostic[]
}

/** 禁止 juice 去抓取任何外部资源（保持 headless、无网络、可复现）。 */
function juiceOptions(theme: Theme) {
  return {
    extraCss: compileThemeToCss(theme),
    applyStyleTags: false,
    removeStyleTags: true,
    insertPreservedExtraCss: false,
    preserveMediaQueries: false,
    preserveFontFaces: false,
    preserveKeyFrames: false,
    preservePseudos: false,
    // 保留组件自带的 `!important`。
    // 不保留的话它会在内联阶段被无声抹掉 —— `:::hscroll` 轨道的 `max-width:N% !important`
    // 正是靠它顶掉读者端给 section 压的 `max-width:100%`（§35.10）。
    // 现有 36 套主题与其它组件都不写 `!important`，所以这个开关对既有输出零影响。
    preserveImportant: true,
    webResources: {
      links: false,
      scripts: false,
      images: false,
      svgs: false,
    },
  }
}

/** 转义 HTML 属性值（style 里的字体名可能带双引号，必须转义后再拼进属性）。 */
function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
}

export interface RenderOptions {
  /** 用户自定义组件（本地组件库），用 `:::名字` 调用。 */
  userComponents?: Record<string, UserComponentDef>
}

/** 主题校验失败时抛出，携带结构化 issues 供上层转成各自的错误格式。 */
export class InvalidThemeError extends Error {
  readonly issues: ThemeIssue[]

  constructor(issues: ThemeIssue[]) {
    const detail = issues.map((i) => `${i.path}: ${i.message}`).join('；')
    super(`主题不合法，无法渲染：${detail}`)
    this.name = 'InvalidThemeError'
    this.issues = issues
  }
}

/** 统一渲染编译结果：HTML、主题校验、组件树与诊断来自同一轮编译。 */
export interface RenderCompilation extends RenderResult {
  /** 解析一次的组件/Markdown 节点树；供调用方只读复用，不会二次解析。 */
  nodes: RenderNode[]
}

/**
 * 编译一篇 Markdown：主题校验 + 组件树解析（仅一次）+ 组件渲染 + 样式内联。
 * 调用方复用返回的 `nodes` / `diagnostics` / `theme`，不要再次解析正文。
 * @param markdown 文章 Markdown
 * @param theme 待校验的主题
 * @param options 额外选项（用户自定义组件）
 */
export function compileMarkdown(
  markdown: string,
  theme: Theme,
  options: RenderOptions = {},
): RenderCompilation {
  const validation = validateTheme(theme)
  if (!validation.ok || !validation.theme) {
    throw new InvalidThemeError(validation.issues)
  }
  const safeTheme = validation.theme

  const body = compileMarkdownBody(markdown, {
    theme: safeTheme.tokens,
    componentStyles: safeTheme.components,
    userComponents: options.userComponents,
    decorations: safeTheme.decorations,
  })
  // 有 :::canvas 时页边距由画布接管（组件会输出 data-swx="canvas" 标记）。
  const hasCanvas = body.html.includes('data-swx="canvas"')
  const baseStyle = compileRootBaseStyle(safeTheme, { hasCanvas })
  // 注意：主题的 fontFamily 常带双引号（如 Georgia, "Songti SC"），
  // 不转义会截断 style 属性，导致根节点的 font-size/color/line-height 全部丢失。
  const wrapped = `<section style="${escapeAttribute(baseStyle)}">${body.html}</section>`
  const html = juice(wrapped, juiceOptions(safeTheme))

  return {
    html,
    theme: safeTheme,
    diagnostics: body.diagnostics.length ? body.diagnostics : undefined,
    nodes: body.nodes,
  }
}

/**
 * 渲染一篇 Markdown 为微信兼容的内联样式 HTML。
 * @param markdown 文章 Markdown
 * @param theme 待校验的主题
 * @param options 额外选项（用户自定义组件）
 */
export function renderMarkdownToHtml(
  markdown: string,
  theme: Theme,
  options: RenderOptions = {},
): RenderResult {
  const { html, theme: safeTheme, diagnostics } = compileMarkdown(markdown, theme, options)
  return { html, theme: safeTheme, diagnostics }
}
