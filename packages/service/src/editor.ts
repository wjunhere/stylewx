/**
 * 编辑器端点的 service 编排：把原先写在 apps/mcp-server/src/index.ts 里的业务规则
 * （轻量渲染、HTML 导入、上传图片处理、主题封面生成）收回 service 层。
 *
 * HTTP 入口只保留协议适配（读 JSON、base64 编解码、状态码），不再直接触碰
 * @stylewx/components / @stylewx/preview 的组合规则。
 */
import { buildPalette, htmlToMarkdown } from '@stylewx/components'
import type { ComponentDiagnostic, HtmlImportResult } from '@stylewx/components'
import { renderCoverPng, prepareImage } from '@stylewx/preview'
import type { Theme } from '@stylewx/theme'
import type { ValidationReport } from '@stylewx/validator'
import { serviceError } from './errors.js'
import { saveImageAsset } from './image-store.js'
import { withPlaceholderImages } from './previews.js'
import { renderPreview } from './render.js'
import { resolveTheme } from './themes.js'

export interface EditorPreviewParams {
  markdown: string
  theme?: unknown
  /** 仅组件库示例预览为 true：把 example.com 占位图换成本地内联 SVG。 */
  placeholders?: boolean
}

export interface EditorPreviewResult {
  html: string
  validation: ValidationReport
  theme: Theme
  diagnostics: ComponentDiagnostic[]
}

/** 编辑器实时渲染：默认主题 magazine、默认跳过截图。 */
export async function renderEditorPreview(params: EditorPreviewParams): Promise<EditorPreviewResult> {
  const markdown = typeof params.markdown === 'string' ? params.markdown : ''
  if (!markdown) {
    throw serviceError('missing_content', '缺少 markdown 正文。', '请提供 markdown 字段。')
  }
  const theme = resolveTheme(params.theme ?? 'magazine')
  const source = params.placeholders === true ? withPlaceholderImages(markdown) : markdown
  const result = await renderPreview(source, theme, { includeScreenshot: false })
  return {
    html: result.html,
    validation: result.validation,
    theme: result.theme,
    diagnostics: result.diagnostics ?? [],
  }
}

/** 把 HTML 导入为 Markdown；空输入与解析失败都转成统一错误。 */
export function importHtmlToMarkdown(html: string): HtmlImportResult {
  const input = typeof html === 'string' ? html : ''
  if (!input.trim()) {
    throw serviceError('missing_content', '缺少 html 内容。', '请提供 html 字段（完整文档或片段均可）。')
  }
  try {
    return htmlToMarkdown(input)
  } catch (error) {
    throw serviceError(
      'import_failed',
      `HTML 解析失败：${error instanceof Error ? error.message : String(error)}`,
      '请确认导入的是 stylewx 渲染的 HTML（或标准 HTML 片段）。',
    )
  }
}

/** 编辑器上传图片的软预算（微信素材库远大于此，超出仍允许但要显式提示）。 */
export const UPLOAD_IMAGE_MAX_BYTES = 900 * 1024

export interface StoreUploadedImageOptions {
  /** 上传前的原图字节数（提示里用；缺省用传入 bytes.length）。 */
  rawBytes?: number
  /** 覆盖压缩预算（测试用）。 */
  maxBytes?: number
  /** 覆盖资产库目录（测试用）。 */
  dir?: string
}

export interface StoreUploadedImageResult {
  url: string
  bytes: number
  width: number
  height: number
  changed: boolean
  overBudget: boolean
  fellBack: boolean
  jpegQuality?: number
  note: string
}

/** 处理并落库一张上传图片：超预算才重编，返回可直接给编辑器的字段与提示。 */
export async function storeUploadedImage(
  bytes: Uint8Array,
  mime: string,
  options: StoreUploadedImageOptions = {},
): Promise<StoreUploadedImageResult> {
  const prepared = await prepareImage(bytes, mime, {
    maxBytes: options.maxBytes ?? UPLOAD_IMAGE_MAX_BYTES,
  })
  const saved = saveImageAsset(
    prepared.bytes,
    prepared.mimeType,
    options.dir ? { dir: options.dir } : undefined,
  )
  const rawBytes = typeof options.rawBytes === 'number' && options.rawBytes > 0 ? options.rawBytes : bytes.length
  const kb = (value: number): string => `${Math.round(value / 1024)}KB`
  const dims = prepared.width ? `（${prepared.width}×${prepared.height}）` : ''
  const note = prepared.changed
    ? `${prepared.overBudget ? '仍超预算，已压到可用最小' : '已压缩'}：${kb(rawBytes)} → ${kb(saved.bytes)}${dims}`
    : prepared.fellBack
      ? `原图 ${kb(rawBytes)} 超过 900KB 预算，但压缩后反而更大，已保留原图（像素优先）`
      : ''
  return {
    url: saved.urlPath,
    bytes: saved.bytes,
    width: prepared.width,
    height: prepared.height,
    changed: prepared.changed,
    overBudget: prepared.overBudget,
    fellBack: prepared.fellBack,
    ...(prepared.jpegQuality ? { jpegQuality: prepared.jpegQuality } : {}),
    note,
  }
}

export interface RenderCoverImageParams {
  title?: string
  brand?: string
  meta?: string
  theme?: unknown
}

/** 用当前主题主色生成带标题的封面 PNG（编辑器封面预览用）。 */
export async function renderCoverImage(
  params: RenderCoverImageParams = {},
): Promise<{ png: Buffer; mime: 'image/png' }> {
  const theme = resolveTheme(params.theme ?? 'magazine')
  const palette = buildPalette(theme.tokens)
  const title = typeof params.title === 'string' && params.title.trim() ? params.title : '未命名文章'
  const result = await renderCoverPng({
    title,
    brand: typeof params.brand === 'string' ? params.brand : undefined,
    meta: typeof params.meta === 'string' ? params.meta : undefined,
    primary: palette.primary,
  })
  return { png: result.png, mime: 'image/png' }
}
