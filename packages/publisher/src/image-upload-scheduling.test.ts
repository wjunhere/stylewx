import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import {
  DraftImageError,
  WeChatClient,
  relocateExternalImages,
  publishDraft,
} from './index.js'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const assetsDir = join(repoRoot, 'docs', 'assets')
const missingDir = mkdtempSync(join(tmpdir(), 'stylewx-publisher-missing-'))
afterAll(() => rmSync(missingDir, { recursive: true, force: true }))

function assetRef(name: string): string {
  return pathToFileURL(join(assetsDir, name)).href
}

function assetBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(assetsDir, name)))
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function expectedMediaId(name: string): string {
  return `media_${sha256(assetBytes(name)).slice(0, 12)}`
}

function expectedUrl(name: string): string {
  return `https://mmbiz.qpic.cn/mmbiz_png/offline_${sha256(assetBytes(name)).slice(0, 12)}.png`
}

function missingRef(name: string): string {
  return pathToFileURL(join(missingDir, name)).href
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

/** 真实读本地文件；不认识的来源返回 undefined，交给 HTTP 下载路径。 */
function resolveLocalFile(src: string): { bytes: Uint8Array; mimeType: string } | undefined {
  if (!src.startsWith('file://')) return undefined
  let path: string
  try {
    path = fileURLToPath(src)
  } catch {
    return undefined
  }
  const mimeType = MIME_BY_EXT[extname(path).toLowerCase()]
  if (!mimeType) return undefined
  try {
    const bytes = readFileSync(path)
    if (bytes.length === 0) return undefined
    return { bytes: new Uint8Array(bytes), mimeType }
  } catch {
    return undefined
  }
}

interface UploadRecord {
  type: string
  filename: string
  bytes: Uint8Array
  sha256: string
  mediaId: string
  url?: string
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

function parseMultipart(body: Buffer, contentType: string): { filename: string; bytes: Uint8Array } {
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType)
  const boundary = (boundaryMatch?.[1] ?? boundaryMatch?.[2] ?? '').trim()
  if (!boundary) throw new Error('缺少 multipart boundary')
  const headerEnd = body.indexOf(Buffer.from('\r\n\r\n'))
  if (headerEnd < 0) throw new Error('multipart 缺少头部结束')
  const header = body.subarray(0, headerEnd).toString('utf8')
  const filename = /filename="([^"]*)"/i.exec(header)?.[1]
  if (!filename) throw new Error('multipart 缺少 filename')
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)
  if (!body.subarray(body.length - tail.length).equals(tail)) {
    throw new Error('multipart 结尾格式错误')
  }
  const start = headerEnd + 4
  const end = body.length - tail.length
  return { filename, bytes: new Uint8Array(body.subarray(start, end)) }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

interface OfflineServerOptions {
  delaysByFilename?: Record<string, number>
}

/** 真实本地 HTTP 服务：模拟微信 token / add_material / draft/add 的线协议，全离线。 */
async function startOfflineWeChatServer(options: OfflineServerOptions = {}) {
  const stats = { tokenRequests: 0, draftRequests: 0, activeUploads: 0, maxActiveUploads: 0 }
  const uploads: UploadRecord[] = []
  const drafts: unknown[] = []
  const completedFilenames: string[] = []
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname === '/cgi-bin/token') {
        stats.tokenRequests += 1
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ access_token: 'offline_token', expires_in: 7200 }))
        return
      }
      if (url.pathname === '/cgi-bin/material/add_material') {
        stats.activeUploads += 1
        stats.maxActiveUploads = Math.max(stats.maxActiveUploads, stats.activeUploads)
        try {
          const body = await readBody(req)
          const { filename, bytes } = parseMultipart(body, String(req.headers['content-type'] ?? ''))
          const type = url.searchParams.get('type') ?? ''
          const hash = sha256(bytes)
          const record: UploadRecord = {
            type,
            filename,
            bytes,
            sha256: hash,
            mediaId: `media_${hash.slice(0, 12)}`,
            url: type === 'image' ? `https://mmbiz.qpic.cn/mmbiz_png/offline_${hash.slice(0, 12)}.png` : undefined,
          }
          uploads.push(record)
          const delayMs = options.delaysByFilename?.[filename] ?? 0
          if (delayMs > 0) await delay(delayMs)
          completedFilenames.push(filename)
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify(
              record.url
                ? { media_id: record.mediaId, url: record.url }
                : { media_id: record.mediaId },
            ),
          )
        } finally {
          stats.activeUploads -= 1
        }
        return
      }
      if (url.pathname === '/cgi-bin/draft/add') {
        stats.draftRequests += 1
        drafts.push(JSON.parse((await readBody(req)).toString('utf8')) as unknown)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ media_id: 'draft_offline' }))
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ errcode: 404, errmsg: 'not found' }))
    } catch (error) {
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ errcode: 500, errmsg: error instanceof Error ? error.message : String(error) }))
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('本地服务未取得端口')
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    uploads,
    drafts,
    completedFilenames,
    stats,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
        server.closeAllConnections()
      }),
  }
}

function makeClient(baseUrl: string): WeChatClient {
  return new WeChatClient({ appId: 'offline_app', appSecret: 'offline_secret', baseUrl })
}

describe('图片上传去重与有限并发（真实本地素材 + 离线本地服务）', () => {
  it('同一来源跨正文、背景与 SVG 只上传一次并全部换成同一素材 URL', async () => {
    const server = await startOfflineWeChatServer()
    try {
      const mark = assetRef('logo-mark.png')
      const lockup = assetRef('logo-lockup.png')
      const html = [
        `<section><p><img src="${mark}"></p></section>`,
        `<section style="background-image:url(${mark});background-size:cover">bg</section>`,
        `<svg><image href="${mark}"></image><image xlink:href="${lockup}"></image></svg>`,
        `<section style="background-image:url(${lockup})">bg2</section>`,
        `<img src="${mark}">`,
        `<img src="https://mmbiz.qpic.cn/ok.png">`,
      ].join('')
      const result = await relocateExternalImages(html, makeClient(server.baseUrl), {
        resolveLocal: resolveLocalFile,
        concurrency: 3,
      })

      expect(result.failed).toEqual([])
      expect(result.uploaded.map((item) => item.original)).toEqual([mark, lockup])
      expect(result.uploaded.map((item) => item.media_id)).toEqual([
        expectedMediaId('logo-mark.png'),
        expectedMediaId('logo-lockup.png'),
      ])
      expect(server.uploads).toHaveLength(2)
      expect(server.uploads.every((item) => item.type === 'image')).toBe(true)
      expect(server.uploads.map((item) => item.filename).sort()).toEqual(['logo-lockup.png', 'logo-mark.png'])
      expect(server.uploads.map((item) => item.sha256).sort()).toEqual(
        [sha256(assetBytes('logo-lockup.png')), sha256(assetBytes('logo-mark.png'))].sort(),
      )
      for (const upload of server.uploads) {
        expect(Buffer.from(upload.bytes.subarray(0, 8)).toString('hex')).toBe('89504e470d0a1a0a')
      }

      const markUrl = expectedUrl('logo-mark.png')
      const lockupUrl = expectedUrl('logo-lockup.png')
      expect(result.html).not.toContain('file://')
      expect(result.html.split(markUrl).length - 1).toBe(4)
      expect(result.html.split(lockupUrl).length - 1).toBe(2)
      expect(result.html).toMatch(/url\(https:\/\/mmbiz\.qpic\.cn\/mmbiz_png\/offline_/)
      expect(result.html).not.toContain('url(&quot;')
      expect(result.html).not.toContain('xlink:href')
      expect(result.skipped).toContain('https://mmbiz.qpic.cn/ok.png')
    } finally {
      await server.close()
    }
  })

  it('并发受限且完成乱序时仍按文档顺序登记并正确回写', async () => {
    const names = [
      'logo-mark.png',
      'logo-mono.png',
      'logo-lockup.png',
      'banner-640x200.png',
      'banner-1280x420.png',
      'component-library.png',
    ]
    const server = await startOfflineWeChatServer({
      delaysByFilename: { 'logo-mark.png': 120, 'logo-mono.png': 15, 'logo-lockup.png': 15 },
    })
    try {
      const refs = names.map(assetRef)
      const html = refs
        .map((ref, index) => {
          if (index % 3 === 0) return `<img src="${ref}">`
          if (index % 3 === 1) return `<section style="background-image:url(${ref})">x</section>`
          return `<svg><image href="${ref}"></image></svg>`
        })
        .join('')
      const result = await relocateExternalImages(html, makeClient(server.baseUrl), {
        resolveLocal: resolveLocalFile,
        concurrency: 3,
      })

      expect(server.stats.maxActiveUploads).toBe(3)
      expect(server.stats.tokenRequests).toBe(1)
      expect(server.uploads).toHaveLength(names.length)
      expect(server.completedFilenames[0]).not.toBe('logo-mark.png')
      expect(result.failed).toEqual([])
      expect(result.uploaded.map((item) => item.original)).toEqual(refs)
      expect(result.uploaded.map((item) => item.media_id)).toEqual(names.map(expectedMediaId))
      expect(result.uploaded.map((item) => item.url)).toEqual(names.map(expectedUrl))
      for (const name of names) expect(result.html).toContain(expectedUrl(name))
      expect(result.html).not.toContain('file://')
    } finally {
      await server.close()
    }
  })

  it('缺图按来源去重并按文档顺序报告；发布在封面上传与 draft/add 之前阻断', async () => {
    const server = await startOfflineWeChatServer({ delaysByFilename: { 'logo-mark.png': 80 } })
    try {
      const client = makeClient(server.baseUrl)
      const validMark = assetRef('logo-mark.png')
      const validMono = assetRef('logo-mono.png')
      const cover = assetRef('logo-lockup.png')
      const missingA = missingRef('missing-a.png')
      const missingB = missingRef('missing-b.png')
      const html =
        `<img src="${validMark}">` +
        `<img src="${missingA}">` +
        `<section style="background-image:url(${missingB})">x</section>` +
        `<svg><image href="${missingA}"></image></svg>` +
        `<img src="${validMono}">`

      let caught: unknown
      try {
        await publishDraft(client, {
          title: '缺图阻断',
          content: html,
          coverImage: cover,
          resolveLocal: resolveLocalFile,
          concurrency: 2,
        })
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(DraftImageError)
      expect((caught as Error).message).toContain('2 处')
      expect((caught as Error).message).toContain('missing-a.png')
      expect(server.drafts).toHaveLength(0)
      expect(server.stats.draftRequests).toBe(0)
      expect(server.uploads.some((item) => item.type === 'thumb')).toBe(false)
      expect(server.uploads.some((item) => item.filename === 'logo-lockup.png')).toBe(false)
    } finally {
      await server.close()
    }
  })

  it('relocate:false 只检查不上传、HTML 原样保留，并阻断需要搬运的建稿', async () => {
    const server = await startOfflineWeChatServer()
    try {
      const client = makeClient(server.baseUrl)
      const mark = assetRef('logo-mark.png')
      const mono = assetRef('logo-mono.png')
      const lockup = assetRef('logo-lockup.png')
      let resolverCalls = 0
      const html =
        `<img src="${mark}">` +
        `<section style="background-image:url(${mono})">x</section>` +
        `<svg><image href="${lockup}"></image></svg>` +
        `<img>` +
        `<img src="https://mmbiz.qpic.cn/ok.png">`
      const result = await relocateExternalImages(html, client, {
        checkOnly: true,
        resolveLocal: (src) => {
          resolverCalls += 1
          return resolveLocalFile(src)
        },
        concurrency: 2,
      })

      expect(result.html).toBe(html)
      expect(result.uploaded).toEqual([])
      expect(result.failed.map((item) => item.src)).toEqual([mark, mono, lockup, 'img'])
      expect(result.failed.slice(0, 3).every((item) => item.reason.includes('开启自动上传'))).toBe(true)
      expect(result.failed[3]?.reason).toContain('正文图片没有地址')
      expect(result.skipped).toEqual(['https://mmbiz.qpic.cn/ok.png'])
      expect(resolverCalls).toBe(0)
      expect(server.stats.tokenRequests).toBe(0)
      expect(server.uploads).toEqual([])

      await expect(
        publishDraft(client, {
          title: '关闭搬运',
          content: `<img src="${mark}">`,
          relocate: false,
          resolveLocal: resolveLocalFile,
        }),
      ).rejects.toThrow(/开启自动上传/)
      expect(server.stats.tokenRequests).toBe(0)
      expect(server.stats.draftRequests).toBe(0)

      const published = await publishDraft(client, {
        title: '已是图床',
        content: '<section><img src="https://mmbiz.qpic.cn/ok.png"></section>',
        relocate: false,
        coverData: { bytes: assetBytes('logo-mark.png'), mimeType: 'image/png' },
      })
      expect(published.media_id).toBe('draft_offline')
      expect(server.uploads).toHaveLength(1)
      expect(server.uploads[0]?.type).toBe('thumb')
      expect(server.drafts).toHaveLength(1)
    } finally {
      await server.close()
    }
  })

  it('封面与正文同源时复用已上传素材，不重复上传缩略图', async () => {
    const server = await startOfflineWeChatServer()
    try {
      const source = assetRef('logo-lockup.png')
      const result = await publishDraft(makeClient(server.baseUrl), {
        title: '同源封面',
        content: `<img src="${source}">`,
        coverImage: source,
        resolveLocal: resolveLocalFile,
        concurrency: 2,
      })

      expect(result.media_id).toBe('draft_offline')
      expect(result.coverMediaId).toBe(expectedMediaId('logo-lockup.png'))
      expect(result.uploadedImages).toEqual([
        {
          original: source,
          url: expectedUrl('logo-lockup.png'),
          media_id: expectedMediaId('logo-lockup.png'),
        },
      ])
      expect(server.uploads).toHaveLength(1)
      expect(server.uploads[0]?.type).toBe('image')
      expect(server.drafts).toHaveLength(1)
      const article = server.drafts[0] as {
        articles: { thumb_media_id: string; content: string }[]
      }
      expect(article.articles[0]?.thumb_media_id).toBe(expectedMediaId('logo-lockup.png'))
      expect(article.articles[0]?.content).toContain(expectedUrl('logo-lockup.png'))
    } finally {
      await server.close()
    }
  })

  it('非法并发数立即报错', async () => {
    const client = makeClient('http://127.0.0.1:1')
    await expect(
      relocateExternalImages('<p>无图</p>', client, { concurrency: 0 }),
    ).rejects.toThrow(/并发数必须是正整数/)
  })
})
