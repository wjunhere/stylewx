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
  return { url: uploaded.url ?? uploaded.media_id, media_id: uploaded.media_id }
}

/** 登记搬运结果（上传 / 失败），两条路径共用一套口径。 */
function record(
  result: RelocateResult,
  src: string,
  outcome: { url: string; media_id: string } | { error: unknown },
): void {
  if ('error' in outcome) {
    result.failed.push({ src, reason: outcome.error instanceof Error ? outcome.error.message : String(outcome.error) })
    return
  }
  result.uploaded.push({ original: src, url: outcome.url, media_id: outcome.media_id })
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

/** 递归处理所有 img / SVG image / 背景图，返回搬运结果。 */
async function processImages(
  node: HastNode,
  client: WeChatClient,
  result: RelocateResult,
  options: RelocateOptions,
): Promise<void> {
  if (!isElement(node)) return

  const tag = node.tagName.toLowerCase()
  // 普通 <img> 与 SVG <image>（轮播/封面用的就是它）都要搬运。
  const srcKey = tag === 'img' ? 'src' : tag === 'image' ? (node.properties.href ? 'href' : 'xlinkHref') : null
  if (srcKey) {
    const src = node.properties[srcKey]
    if (typeof src !== 'string' || !src.trim()) {
      result.failed.push({ src: tag, reason: '正文图片没有地址。' })
    } else if (isWechatImage(src)) {
      result.skipped.push(src)
    } else {
      try {
        const uploaded = await uploadRef(src, client, options)
        if (!isWechatImage(uploaded.url)) throw new Error('上传后未取得微信图片地址。')
        node.properties[srcKey] = uploaded.url
        // SVG <image> 统一用 href（SVG2），避免微信剥离 xlink:href
        if (tag === 'image' && srcKey === 'xlinkHref') {
          delete node.properties.xlinkHref
          node.properties.href = uploaded.url
        }
        record(result, src, uploaded)
      } catch (error) {
        record(result, src, { error })
      }
    }
  }

  // 行内样式里的背景图（:::hero / 图片比例路线 B）：与 <img> 同等对待。
  const style = node.properties['style']
  if (typeof style === 'string') {
    const urls = backgroundUrls(style)
    if (urls.length) {
      const mapping = new Map<string, string>()
      for (const src of urls) {
        if (isWechatImage(src)) {
          result.skipped.push(src)
          mapping.set(src, src)
          continue
        }
        try {
          const uploaded = await uploadRef(src, client, options)
          mapping.set(src, uploaded.url)
          record(result, src, uploaded)
        } catch (error) {
          mapping.set(src, src)
          record(result, src, { error })
        }
      }
      node.properties['style'] = replaceBackgroundUrls(style, mapping)
    }
  }

  if (node.children) {
    for (const child of node.children) await processImages(child, client, result, options)
  }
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
}

export async function relocateExternalImages(
  html: string,
  client: WeChatClient,
  options: RelocateOptions = {},
): Promise<RelocateResult> {
  const processor = unified()
    .use(rehypeParse, { fragment: true })
    .use(rehypeStringify)
  const tree = processor.parse(html) as unknown as HastNode

  const result: RelocateResult = { html: '', uploaded: [], skipped: [], failed: [] }
  if (tree.children) {
    for (const child of tree.children) await processImages(child, client, result, options)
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
