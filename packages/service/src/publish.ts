import { existsSync, readFileSync } from 'node:fs'
import { validateHtml } from '@stylewx/validator'
import type { ValidationReport } from '@stylewx/validator'
import { DraftImageError, publishDraft as publisherPublishDraft } from '@stylewx/publisher'
import type { PublishParams, PublishResult } from '@stylewx/publisher'
import type { WeChatClient } from '@stylewx/publisher'
import { asServiceError, serviceError } from './errors.js'
import type { ServiceError } from './errors.js'
import { resolveLocalImage } from './local-image.js'
import { renderPreview } from './render.js'
import { resolveTheme } from './themes.js'

export function validateArticle(html: string): { report: ValidationReport } {
  return { report: validateHtml(html) }
}

interface DraftSource {
  content?: string
  markdown?: string
  theme?: unknown
}

/** 三个入口共用。直接提交 HTML 时也必须通过校验，Markdown 复用渲染报告。 */
export async function prepareDraftContent({ content, markdown, theme }: DraftSource): Promise<string> {
  let report: ValidationReport
  if (content?.trim()) {
    report = validateHtml(content)
  } else {
    if (!markdown?.trim()) throw serviceError('missing_content', '缺少正文。', '请提供 Markdown 或 HTML。')
    if (!theme) throw serviceError('invalid_theme', '缺少主题。', '使用 Markdown 发布时请提供 theme。')
    const preview = await renderPreview(markdown, resolveTheme(theme), { includeScreenshot: false })
    const fatal = preview.diagnostics?.find((item) => item.level === 'error')
    if (fatal) {
      throw serviceError('component_error', `组件 ${fatal.component} 无法发布：${fatal.message}`, '请先修正组件并重新预览。')
    }
    content = preview.html
    report = preview.validation
  }
  if (!report.pass) {
    const issue = report.issues.find((item) => item.severity === 'error')
    throw serviceError('validation_failed', `正文校验未通过：${issue?.message ?? '请检查正文'}`, issue?.suggestion || '请修正正文后重新预览。')
  }
  return content
}

export interface PublishDraftParams extends Omit<PublishParams, 'content'> {
  content?: string
  markdown?: string
  theme?: unknown
  /**
   * 相对路径图片（如品牌包内 `assets/cover.png`）的解析基准品牌名。
   * 传了 brand 且调用方未自带 resolveLocal 时，service 统一走 resolveLocalImage，
   * 入口不再各写一份 `(src) => resolveLocalImage(src, ...)`。
   */
  brand?: string
}

export async function publishDraft(
  wechat: WeChatClient,
  params: PublishDraftParams,
): Promise<PublishResult | ServiceError> {
  try {
    if (typeof params.title !== 'string' || !params.title.trim()) {
      throw serviceError('missing_title', '缺少标题。', '请提供 title。')
    }
    const { brand, resolveLocal, ...rest } = params
    const content = await prepareDraftContent(rest)
    const resolver = resolveLocal ?? ((src: string) => resolveLocalImage(src, brand ? { brand } : undefined))
    return await publisherPublishDraft(wechat, { ...rest, content, resolveLocal: resolver })
  } catch (error) {
    if (error instanceof DraftImageError) {
      return serviceError('draft_image_failed', error.message, '请检查正文图片和图床设置后重试。')
    }
    return asServiceError(error, 'publish_failed')
  }
}

/** 视频上传参数。 */
export interface UploadVideoParams {
  /** 本地视频文件绝对路径（MP4）。 */
  path: string
  /** 视频标题（素材库列表显示，必填——微信要求 description，否则报 40007）。 */
  title: string
  /** 视频简介，可省略。 */
  description?: string
}

/** 视频上传结果。 */
export interface UploadVideoResult {
  media_id: string
  vid: string
  /** 接口侧的体积限制说明，便于调用方自查。 */
  maxBytes: number
}

/** 微信素材接口对视频的硬限制：MP4、10MB。 */
export const VIDEO_MAX_BYTES = 10 * 1024 * 1024

/**
 * 上传本地视频到微信永久素材库，返回 `video` 占位组件需要的 `vid`。
 *
 * ⚠️ 实测边界（docs/DESIGN.md §20.10）：
 *   - 上传成功 ≠ 立刻可用，微信要**过审**；未过审时取不到 vid，本函数会明确报错而不是返回空串。
 *   - 拿到 vid 也**塞不进正文**——正文里的视频只能人在编辑器点「视频」组件插入。
 *     所以这个工具的用途是「先把视频备好，再手动插入」，不是「一步发布」。
 */
export async function uploadVideo(
  wechat: WeChatClient,
  params: UploadVideoParams,
): Promise<UploadVideoResult | ServiceError> {
  try {
    if (!existsSync(params.path)) {
      throw serviceError('video_not_found', `视频文件不存在：${params.path}`, '请检查路径是否正确。')
    }
    const bytes = new Uint8Array(readFileSync(params.path))
    if (bytes.length > VIDEO_MAX_BYTES) {
      throw serviceError(
        'video_too_large',
        `视频 ${(bytes.length / 1024 / 1024).toFixed(1)}MB 超过素材接口上限 10MB。`,
        '请压缩后重试。后台 UI 上传的限制更宽松，但接口就是 10MB。',
      )
    }
    const filename = params.path.split(/[\/]/).pop() ?? 'video.mp4'
    const r = await wechat.uploadVideo(bytes, filename, {
      title: params.title,
      introduction: params.description ?? '',
    })
    return { media_id: r.media_id, vid: r.vid, maxBytes: VIDEO_MAX_BYTES }
  } catch (error) {
    return asServiceError(error, 'video_upload_failed')
  }
}
