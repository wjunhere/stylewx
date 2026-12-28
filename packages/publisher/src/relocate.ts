/**
 * 把 HTML 里的外链图片搬到微信素材库，并把引用换成 mmbiz 图床。
 *
 * 两种引用都要搬：
 * ① `<img src>` / SVG `<image href>`；
 * ② 行内样式里的 `background-image: url(...)` —— 海报原语（`:::hero` / 图片比例路线 B）用背景图做底，
 *   而**背景图 URL 不会被微信清洗成占位、它直接整块不显示**（与 `<img>` 被整条删除同类）。
 *   只改 img 不改背景图的话，本地预览一切正常、草稿回读属性全在，读者端看到的是一块空白 ——
 *   这正是「本地全绿、真机白板」那类事故，所以背景图搬运做在管线里，而不是靠使用者记得。
 */
import { unified } from 'unified'
import rehypeParse from 'rehype-parse'
import rehypeStringify from 'rehype-stringify'
import { WeChatClient } from './client.js'

const ALLOWED_IMAGE_HOSTS = ['mmbiz.qpic.cn', 'wx.qlogo.cn', 'mp.weixin.qq.com']

/** 单次搬运的最大并发上传数（同一任务内的下载与上传串行，任务之间并发）。 */
export const DEFAULT_IMAGE_CONCURRENCY = 4

export interface UploadedImage {
  original: string
  url: string
  media_id: string
}

export interface RelocateResult {
  html: string
  /** 成功搬运到素材库的图片。 */
  uploaded: UploadedImage[]
  /** 被忽略（本就是微信/内联 data uri）的图片。 */
  skipped: string[]
  /** 搬运失败的图片（含原因）。 */
  failed: { src: string; reason: string }[]
}

function isWechatImage(src: string): boolean {
  const s = src.trim()
  if (s.startsWith('data:image/')) return true
  try {
    const url = new URL(s)
    const host = url.hostname.toLowerCase()
    return host === 'mmbiz.qpic.cn' || host.endsWith('.qpic.cn') || ALLOWED_IMAGE_HOSTS.includes(host)
  } catch {
    return false
  }
}

/** 上传结果必须是有效的 http(s) 微信图片地址；不能拿 media_id 冒充 URL。 */
export function requireWechatImageUrl(uploaded: { url?: string }): string {
  const url = uploaded.url?.trim() ?? ''
  if (!url || !/^https?:\/\//i.test(url) || !isWechatImage(url)) {
    throw new Error('上传后未取得微信图片地址。')
  }
  return url
}

interface HastNode {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

function isElement(node: HastNode): node is HastNode & { tagName: string; properties: Record<string, unknown> } {
  return node.type === 'element' && typeof node.tagName === 'string'
}

/** 可能引用图片的 CSS 属性（`background` 简写也算）。 */
const BACKGROUND_PROPS = new Set(['background', 'background-image'])

/** `url(...)` 里的引用（引号可有可无）。 */
const URL_FN = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi

/**
 * 按 `;` 切行内样式，但**只在括号外切**：
 * `data:image/svg+xml;base64,…` 里的分号不是声明分隔符，切错了会把 data URI 弄成两个坏声明。
 */
function splitDeclarations(style: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < style.length; i += 1) {
    const ch = style[i]
    if (ch === '(') depth += 1
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (ch === ';' && depth === 0) {
      out.push(style.slice(start, i))
      start = i + 1
    }
  }
  out.push(style.slice(start))
  return out
}

/**
 * 搬运一个引用（下载 → 上传），返回最终 URL；失败抛错。
 * 本地能解析的（编辑器资产库 / 文件路径）不走 HTTP —— 相对路径拿去请求必然拿到一个
 * 看起来像「网络坏了」的 404。
 */
async function uploadRef(
  src: string,
  client: WeChatClient,
  options: RelocateOptions,
): Promise<{ url: string; media_id: string }> {
  if (options.checkOnly) throw new Error('请开启自动上传，或使用微信素材库图片。')
  const local = options.resolveLocal?.(src)
  if (!local && !/^https?:\/\//i.test(src)) throw new Error('无法读取本地图片，请检查文件路径或品牌目录。')
  const { bytes, mimeType } = local ?? (await client.downloadImage(src))
  const uploaded = await client.uploadImage(bytes, guessFilename(src), mimeType)
  return { url: requireWechatImageUrl(uploaded), media_id: uploaded.media_id }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export type SettledTaskResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: unknown }

type UploadOutcome = SettledTaskResult<{ url: string; media_id: string }>
interface ImageRef {
  kind: 'attribute' | 'background'
  node: HastNode
  tag: string
  srcKey?: string
  source?: string
  missing: boolean
}

function resolveConcurrency(value: number | undefined): number {
  const concurrency = value ?? DEFAULT_IMAGE_CONCURRENCY
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error(`图片上传并发数必须是正整数，收到：${String(value)}`)
  }
  return concurrency
}

/**
 * 固定队列顺序的有界并发调度器：按输入下标登记结果，单个任务失败不影响其它任务。
 * 生产图片搬运与离线调度测试共用此实现。
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  handler: (item: T, index: number) => Promise<R>,
): Promise<SettledTaskResult<R>[]> {
  const limit = resolveConcurrency(concurrency)
  const results = new Array<SettledTaskResult<R>>(items.length)
  let cursor = 0
  const worker = async (): Promise<void> => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      try {
        results[index] = { ok: true, value: await handler(items[index]!, index) }
      } catch (error) {
        results[index] = { ok: false, error }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()))
  return results
}

/** 按来源去重后，以固定队列顺序启动最多 `concurrency` 个上传任务。 */
async function uploadWithLimit(
  sources: string[],
  client: WeChatClient,
  options: RelocateOptions,
  concurrency: number,
): Promise<UploadOutcome[]> {
  if (options.checkOnly) {
    const error = new Error('请开启自动上传，或使用微信素材库图片。')
    return sources.map(() => ({ ok: false, error }))
  }
  return runWithConcurrency(sources, concurrency, (source) => uploadRef(source, client, options))
}

/** 收集行内样式里 `background` / `background-image` 的 `url(...)`（去重，按出现顺序）。 */
function backgroundUrls(style: string): string[] {
  if (!/url\(/i.test(style)) return []
  const urls: string[] = []
  for (const segment of splitDeclarations(style)) {
    const colon = segment.indexOf(':')
    if (colon <= 0) continue
    if (!BACKGROUND_PROPS.has(segment.slice(0, colon).trim().toLowerCase())) continue
    const value = segment.slice(colon + 1)
    URL_FN.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = URL_FN.exec(value)) !== null) {
      const src = (m[2] ?? '').trim()
      if (src && !urls.includes(src)) urls.push(src)
    }
  }
  return urls
}

/**
 * `url()` **不加引号**时不能出现的字符 → 百分号编码。
 *
 * 为什么必须不加引号（v5 实测，§35.16 ②）：带引号的 `url('…')` 会让微信**把整条 style 属性清空**
 * —— 数字实体 `&#x22;` 与单引号字面量都中招，不加引号才存活。而 relocate 写回时是 hast 属性值，
 * 经 rehype-stringify 会把 `"` 转成 `&#x22;`，正好撞在枪口上：背景图连同 background-size、
 * 文字颜色、内边距一起消失，本地预览却完全正常。
 */
function encodeUrlForCss(raw: string): string {
  return raw
    .trim()
    .replace(/[()'"\s;\\]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
}

/** 把行内样式里背景声明的 `url(旧)` 换成 `url(新)`；其余声明原样不动。 */
function replaceBackgroundUrls(style: string, mapping: Map<string, string>): string {
  return splitDeclarations(style)
    .map((segment) => {
      const colon = segment.indexOf(':')
      if (colon <= 0) return segment
      const property = segment.slice(0, colon).trim().toLowerCase()
      if (!BACKGROUND_PROPS.has(property)) return segment
      const value = segment.slice(colon + 1).replace(URL_FN, (whole, _quote: string, inner: string) => {
        const finalUrl = mapping.get(inner.trim())
        // 搬不动的（本来就在微信图床 / 上传失败）保持原样：宁可原样留个外链让人看见，
        // 也不要静默删掉一层背景 —— 后者在本地预览里完全看不出来。
        return finalUrl && finalUrl !== inner.trim() ? `url(${encodeUrlForCss(finalUrl)})` : whole
      })
      return `${segment.slice(0, colon)}:${value}`
    })
    .join(';')
}

/** 按文档顺序收集所有 img / SVG image / 背景图引用（不发起 I/O）。 */
function collectImageRefs(node: HastNode, refs: ImageRef[]): void {
  if (!isElement(node)) return

  const tag = node.tagName.toLowerCase()
  // 普通 <img> 与 SVG <image>（轮播/封面用的就是它）都要搬运。
  // rehype 把 `xlink:href` 解析成 `xLinkHref`；旧写法 `xlinkHref` 兼容手工构造的 hast。
  const srcKey =
    tag === 'img'
      ? 'src'
      : tag === 'image'
        ? node.properties.href
          ? 'href'
          : node.properties.xLinkHref
            ? 'xLinkHref'
            : 'xlinkHref'
        : null
  if (srcKey) {
    const src = node.properties[srcKey]
    if (typeof src !== 'string' || !src.trim()) {
      refs.push({ kind: 'attribute', node, tag, srcKey, missing: true })
    } else {
      refs.push({ kind: 'attribute', node, tag, srcKey, source: src.trim(), missing: false })
    }
  }

  const style = node.properties['style']
  if (typeof style === 'string') {
    for (const src of backgroundUrls(style)) {
      const source = src.trim()
      if (source) refs.push({ kind: 'background', node, tag, source, missing: false })
    }
  }

  if (node.children) {
    for (const child of node.children) collectImageRefs(child, refs)
  }
}

function parseImageRefs(html: string) {
  const processor = unified()
    .use(rehypeParse, { fragment: true })
    .use(rehypeStringify)
  const tree = processor.parse(html) as unknown as HastNode
  const refs: ImageRef[] = []
  if (tree.children) {
    for (const child of tree.children) collectImageRefs(child, refs)
  }
  return { processor, tree, refs }
}

function planUploadSources(refs: ImageRef[]): {
  sources: string[]
  jobIndexBySource: Map<string, number>
} {
  const jobIndexBySource = new Map<string, number>()
  const sources: string[] = []
  for (const ref of refs) {
    if (ref.missing) continue
    const source = ref.source?.trim() ?? ''
    if (!source || isWechatImage(source)) continue
    if (!jobIndexBySource.has(source)) {
      jobIndexBySource.set(source, sources.length)
      sources.push(source)
    }
  }
  return { sources, jobIndexBySource }
}

export interface ImageRelocationPlan {
  /** 需要上传的来源，按首次出现顺序去重。 */
  sources: string[]
  /** 已是微信图床或内联 data URI 的来源（按出现顺序）。 */
  skipped: string[]
  /** 缺少地址的图片标签名（按出现顺序）。 */
  missing: string[]
}

/** 只做来源规划（解析与去重），不读文件、不发起网络请求。 */
export function planImageRelocations(html: string): ImageRelocationPlan {
  const { refs } = parseImageRefs(html)
  const { sources } = planUploadSources(refs)
  const skipped: string[] = []
  const missing: string[] = []
  for (const ref of refs) {
    if (ref.missing) {
      missing.push(ref.tag)
      continue
    }
    const source = ref.source?.trim() ?? ''
    if (!source) continue
    if (isWechatImage(source)) skipped.push(source)
  }
  return { sources, skipped, missing }
}


function guessFilename(src: string): string {
  const clean = src.split('?')[0] ?? ''
  const last = clean.split('/').filter(Boolean).pop() ?? 'image'
  if (/\.[a-z0-9]{2,5}$/i.test(last)) return last
  return `image_${Math.random().toString(36).slice(2, 8)}.jpg`
}

/** 递归扫一遍：还有没有「没搬成微信图床」的背景图（发布前的硬断言）。 */
function findUnrelocatedBackgrounds(node: HastNode, out: string[]): void {
  if (!isElement(node)) return
  const style = node.properties['style']
  if (typeof style === 'string') {
    for (const src of backgroundUrls(style)) {
      if (!isWechatImage(src)) out.push(src)
    }
  }
  for (const child of node.children ?? []) findUnrelocatedBackgrounds(child, out)
}

/**
 * 搬运 HTML 中所有外链图片到微信素材库。
 * @param html 已渲染的内联样式 HTML
 * @param client 已配置的微信客户端
 * @param options.resolveLocal 可选：把非 http(s) 引用（本地路径 / 本地资产 URL）解析回字节。
 *   返回 undefined 表示调用方不认识这个源，交回默认的 HTTP 下载。
 *   为什么做成钩子：publisher 只负责微信协议，不该知道本地文件系统长什么样。
 */
export interface RelocateOptions {
  /** 关闭自动搬运时仍需检查所有图片，不能静默丢图。 */
  checkOnly?: boolean
  /** 把非 http(s) 引用解析回字节；返回 undefined 则交回默认 HTTP 下载。 */
  resolveLocal?: (src: string) => { bytes: Uint8Array; mimeType: string } | undefined
  /** 单次搬运的最大并发上传数，默认 {@link DEFAULT_IMAGE_CONCURRENCY}。 */
  concurrency?: number
}

export async function relocateExternalImages(
  html: string,
  client: WeChatClient,
  options: RelocateOptions = {},
): Promise<RelocateResult> {
  const concurrency = resolveConcurrency(options.concurrency)
  const { processor, tree, refs } = parseImageRefs(html)

  const result: RelocateResult = { html: '', uploaded: [], skipped: [], failed: [] }

  // 同一来源只生成一个上传任务；任务按首次出现顺序入队。
  const { sources, jobIndexBySource } = planUploadSources(refs)
  const outcomes = sources.length > 0 ? await uploadWithLimit(sources, client, options, concurrency) : []

  const mapping = new Map<string, string>()
  const uploadedSeen = new Set<string>()
  const failedSeen = new Set<string>()
  const backgroundNodes = new Set<HastNode>()

  // 回写与结果登记都按文档顺序走，不受并发完成顺序影响。
  for (const ref of refs) {
    if (ref.missing) {
      result.failed.push({ src: ref.tag, reason: '正文图片没有地址。' })
      continue
    }
    const source = ref.source?.trim() ?? ''
    // 空白背景源不是有效引用（backgroundUrls 已过滤）；这里再兜底避免查不到任务结果。
    if (!source) continue
    if (isWechatImage(source)) {
      result.skipped.push(source)
      continue
    }
    if (ref.kind === 'background') backgroundNodes.add(ref.node)
    const jobIndex = jobIndexBySource.get(source)
    const outcome = jobIndex === undefined ? undefined : outcomes[jobIndex]
    if (!outcome) {
      if (!failedSeen.has(source)) {
        failedSeen.add(source)
        result.failed.push({ src: source, reason: '缺少图片上传结果。' })
      }
      continue
    }
    if (!outcome.ok) {
      if (!failedSeen.has(source)) {
        failedSeen.add(source)
        result.failed.push({ src: source, reason: errorMessage(outcome.error) })
      }
      continue
    }
    const { url, media_id } = outcome.value
    if (ref.kind === 'background') {
      mapping.set(source, url)
    } else if (!options.checkOnly) {
      const properties = ref.node.properties!
      properties[ref.srcKey!] = url
      // SVG <image> 统一用 href（SVG2），避免微信剥离 xlink:href
      if (ref.tag === 'image' && (ref.srcKey === 'xLinkHref' || ref.srcKey === 'xlinkHref')) {
        delete properties.xLinkHref
        delete properties.xlinkHref
        properties.href = url
      }
    }
    if (!uploadedSeen.has(source)) {
      uploadedSeen.add(source)
      result.uploaded.push({ original: source, url, media_id })
    }
  }

  if (!options.checkOnly) {
    for (const node of backgroundNodes) {
      const style = node.properties?.['style']
      if (typeof style === 'string') {
        node.properties!['style'] = replaceBackgroundUrls(style, mapping)
      }
    }
  }

  // 发布前硬断言：背景图必须已经是微信图床地址。
  // 为什么不能只靠「上传失败」那条路径：草稿 API 对**外链**背景图的处理是把整条 style 属性清空
  // （连 background-size / 字色 / 内边距一起没，v5 实测 §35.16 ②），而正文图片只是被删掉。
  // 那种静默失效在本地预览里完全看不出来，所以在这里点名报出来。
  const leftover: string[] = []
  if (tree.children) for (const child of tree.children) findUnrelocatedBackgrounds(child, leftover)
  for (const src of leftover) {
    if (result.failed.some((f) => f.src === src)) continue
    result.failed.push({
      src,
      reason:
        '背景图不是微信素材库地址：草稿 API 会把整条 style 属性清空（连同 background-size / 字色 / 内边距），' +
        '读者端看到的是一块没有样式的空白。请把这张图先上传到素材库，或给它一个能上传的来源。',
    })
  }
  result.html = options.checkOnly ? html : String(processor.stringify(tree as never))
  return result
}
