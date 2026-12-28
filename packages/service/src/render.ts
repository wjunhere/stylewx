import { compileMarkdown, InvalidThemeError } from '@stylewx/core'
import { userComponentMap } from './component-store.js'
import type { Theme } from '@stylewx/theme'
import type { ComponentDiagnostic, ComponentNode, UserComponentDef } from '@stylewx/components'
import { validateHtml } from '@stylewx/validator'
import type { ValidationReport } from '@stylewx/validator'
import { renderIphonePreview } from '@stylewx/preview'
import { inlineMermaidDiagrams } from './mermaid.js'
import { serviceError } from './errors.js'

export interface RenderPreviewResult {
  html: string
  theme: Theme
  validation: ValidationReport
  /** 组件渲染诊断（未知组件、缺参数等）；无问题时省略。 */
  diagnostics?: ComponentDiagnostic[]
  /** 模拟 iPhone 视口（390px）的截图 PNG（若已安装 Chromium）。 */
  screenshotPng?: Buffer
}

/** 取用户自定义组件表：显式传入优先，否则读本地组件库。 */
function safeUserComponents(
  explicit?: Record<string, UserComponentDef>,
): Record<string, UserComponentDef> | undefined {
  if (explicit) return explicit
  const map = userComponentMap()
  return Object.keys(map).length > 0 ? map : undefined
}

/** renderPreview / renderFragment 共享的编译产物：同一轮解析、校验与诊断。 */
interface CompiledRender {
  html: string
  theme: Theme
  validation: ValidationReport
  diagnostics: ComponentDiagnostic[]
  components: { name: string; props: Record<string, string> }[]
}

/**
 * 预览与片段共用的唯一编译入口：主题校验、组件树解析（仅一次）、
 * Mermaid 替换、HTML 校验与组件清单都基于同一份编译结果，不做全局缓存。
 */
async function compileRender(
  markdown: string,
  theme: Theme,
  options: { userComponents?: Record<string, UserComponentDef> },
): Promise<CompiledRender> {
  let compiled
  try {
    compiled = compileMarkdown(markdown, theme, {
      userComponents: safeUserComponents(options.userComponents),
    })
  } catch (error) {
    if (error instanceof InvalidThemeError) {
      const detail = error.issues.map((i) => `${i.path}: ${i.message}`).join('；')
      throw serviceError(
        'invalid_theme',
        `主题不合法：${detail}`,
        '请用符合主题 Schema 的 JSON 传入 theme，或先用 generate_theme 生成主题。',
      )
    }
    throw error
  }
  // :::mermaid 占位 → <img>（Chromium 出图，落本地资产库）；在校验之前做，
  // 校验的才是真正会发布的 HTML。
  const mermaid = await inlineMermaidDiagrams(compiled.html)
  const diagnostics: ComponentDiagnostic[] = [...(compiled.diagnostics ?? [])]
  if (mermaid.failed.length) {
    for (const f of mermaid.failed) {
      diagnostics.push({ component: 'mermaid', message: f.reason, level: 'error' })
    }
  }
  const validation = validateHtml(mermaid.html)
  // 复用同一次解析的组件树，不再对 Markdown 二次 parseComponents。
  const components = compiled.nodes
    .filter((node): node is ComponentNode => node.type === 'component')
    .map((node) => ({ name: node.name, props: { ...node.props } }))

  return { html: mermaid.html, theme: compiled.theme, validation, diagnostics, components }
}

/** 截图失败不致命：保留 HTML 与校验结果，仅省略截图。 */
async function tryScreenshot(html: string): Promise<Buffer | undefined> {
  try {
    const { png } = await renderIphonePreview(html)
    return png
  } catch (error) {
    void error
    return undefined
  }
}

/**
 * 渲染预览：Markdown + 主题 → 内联样式 HTML → 校验报告 → iPhone 视口截图。
 * 截图失败不影响 HTML 与校验结果（降级返回无截图）。
 */
export async function renderPreview(
  markdown: string,
  theme: Theme,
  options: { includeScreenshot?: boolean; userComponents?: Record<string, UserComponentDef> } = {},
): Promise<RenderPreviewResult> {
  const compiled = await compileRender(markdown, theme, { userComponents: options.userComponents })
  const result: RenderPreviewResult = {
    html: compiled.html,
    theme: compiled.theme,
    validation: compiled.validation,
    diagnostics: compiled.diagnostics,
  }

  if (options.includeScreenshot !== false) {
    const png = await tryScreenshot(compiled.html)
    if (png) result.screenshotPng = png
  }

  return result
}

export interface RenderFragmentOptions {
  /** 是否把整段 HTML 返回给调用方（默认 false，避免长文把上下文塞满）。 */
  includeHtml?: boolean
  /** 覆盖本地组件库（默认从 ~/.stylewx/components.json 读取）。 */
  userComponents?: Record<string, UserComponentDef>
  /** 是否返回截图（默认 true，片段渲染很快）。 */
  includeScreenshot?: boolean
}

export interface RenderFragmentResult {
  /** 仅在 includeHtml=true 时返回。 */
  html?: string
  theme: Theme
  validation: ValidationReport
  diagnostics?: ComponentDiagnostic[]
  screenshotPng?: Buffer
  /** 片段中识别到的组件（确认写法是否正确）。 */
  components: { name: string; props: Record<string, string> }[]
}

/**
 * 片段渲染：只渲染一小段（一个组件或一节），用于**逐段迭代**。
 * 默认不返回 HTML、只返回校验/诊断/截图与组件清单，因此比 render_preview 更省上下文。
 */
export async function renderFragment(
  markdown: string,
  theme: Theme,
  options: RenderFragmentOptions = {},
): Promise<RenderFragmentResult> {
  const compiled = await compileRender(markdown, theme, { userComponents: options.userComponents })
  const result: RenderFragmentResult = {
    theme: compiled.theme,
    validation: compiled.validation,
    diagnostics: compiled.diagnostics,
    components: compiled.components,
  }
  if (options.includeHtml) result.html = compiled.html

  if (options.includeScreenshot !== false) {
    const png = await tryScreenshot(compiled.html)
    if (png) result.screenshotPng = png
  }

  return result
}
