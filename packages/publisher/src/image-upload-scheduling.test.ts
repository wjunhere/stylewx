import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import {
  DraftImageError,
  WeChatClient,
  planImageRelocations,
  publishDraft,
  relocateExternalImages,
  requireWechatImageUrl,
  runWithConcurrency,
} from './index.js'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const assetsDir = join(repoRoot, 'docs', 'assets')
const missingDir = mkdtempSync(join(tmpdir(), 'stylewx-publisher-missing-'))
afterAll(() => rmSync(missingDir, { recursive: true, force: true }))

function assetPath(name: string): string {
  return join(assetsDir, name)
}

function assetRef(name: string): string {
  return pathToFileURL(assetPath(name)).href
}

function missingPath(name: string): string {
  return join(missingDir, name)
}

function missingRef(name: string): string {
  return pathToFileURL(missingPath(name)).href
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

/** 真实读本地文件；读不到或不认识的来源返回 undefined。 */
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

/**
 * 只用于「应在触达网络前阻断」的失败路径：地址不可达，不模拟微信、不产生任何成功返回。
 * 若生产代码错误地走到封面或建稿请求，会得到 fetch 失败而不是预期错误。
 */
function unreachableClient(): WeChatClient {
  return new WeChatClient({
    appId: 'unreachable_app',
    appSecret: 'unreachable_secret',
    baseUrl: 'http://127.0.0.1:1',
  })
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

describe('图片搬运规划与并发调度（真实本地素材，无模拟微信服务）', () => {
  it('按文档顺序跨正文、背景与 SVG 去重来源，跳过微信图、缺地址和空白背景', () => {
    const mark = assetRef('logo-mark.png')
    const lockup = assetRef('logo-lockup.png')
    const html = [
      `<section><p><img src="${mark}"></p></section>`,
      `<section style="background-image:url(${mark});background-size:cover">bg</section>`,
      `<svg><image href="${mark}"></image><image xlink:href="${lockup}"></image></svg>`,
      `<section style="background-image:url(${lockup})">bg2</section>`,
      `<img src="${mark}">`,
      `<img src="https://mmbiz.qpic.cn/ok.png">`,
      `<section style="background-image:url()">empty1</section>`,
      `<section style="background-image:url(   )">empty2</section>`,
      `<img>`,
    ].join('')

    const plan = planImageRelocations(html)

    expect(plan.sources).toEqual([mark, lockup])
    expect(plan.skipped).toEqual(['https://mmbiz.qpic.cn/ok.png'])
    expect(plan.missing).toEqual(['img'])
  })

  it('runWithConcurrency 用真实文件读取验证并发上限、乱序完成时的结果顺序', async () => {
    const names = [
      'logo-mark.png',
      'logo-mono.png',
      'logo-lockup.png',
      'banner-640x200.png',
      'banner-1280x420.png',
      'component-library.png',
    ]
    const files = names.map(assetPath)
    const delays = new Map([
      ['logo-mark.png', 80],
      ['logo-mono.png', 15],
      ['logo-lockup.png', 15],
    ])
    let active = 0
    let maxActive = 0
    const completed: string[] = []
    const results = await runWithConcurrency(files, 3, async (file) => {
      active += 1
      maxActive = Math.max(maxActive, active)
      try {
        const bytes = await readFile(file)
        await delay(delays.get(basename(file)) ?? 5)
        completed.push(basename(file))
        return { file, bytes }
      } finally {
        active -= 1
      }
    })

    expect(maxActive).toBe(3)
    expect(completed[0]).not.toBe('logo-mark.png')
    expect(results).toHaveLength(names.length)
    results.forEach((result, index) => {
      expect(result.ok).toBe(true)
      if (!result.ok) throw result.error
      expect(result.value.file).toBe(files[index])
      expect(Buffer.from(result.value.bytes).equals(readFileSync(files[index]!))).toBe(true)
    })
    expect(results.map((result) => (result.ok ? basename(result.value.file) : 'failed'))).toEqual(names)
  })

  it('runWithConcurrency 记录真实文件读取失败的输入下标与错误', async () => {
    const files = [assetPath('logo-mark.png'), missingPath('absent.png'), assetPath('logo-mono.png')]
    let active = 0
    let maxActive = 0
    const results = await runWithConcurrency(files, 2, async (file) => {
      active += 1
      maxActive = Math.max(maxActive, active)
      try {
        return await readFile(file)
      } finally {
        active -= 1
      }
    })

    expect(maxActive).toBeLessThanOrEqual(2)
    expect(results.map((result) => result.ok)).toEqual([true, false, true])
    const failure = results[1]
    if (!failure || failure.ok) throw new Error('预期缺失文件在第 2 个任务失败')
    expect((failure.error as NodeJS.ErrnoException).code).toBe('ENOENT')
    const first = results[0]
    if (!first || !first.ok) throw new Error('预期第 1 个文件读取成功')
    expect(Buffer.from(first.value).equals(readFileSync(files[0]!))).toBe(true)
    const third = results[2]
    if (!third || !third.ok) throw new Error('预期第 3 个文件读取成功')
    expect(Buffer.from(third.value).equals(readFileSync(files[2]!))).toBe(true)
  })

  it('上传结果缺失或不是有效微信图片 URL 时必须报错，不能回退 media_id', () => {
    expect(() => requireWechatImageUrl({})).toThrow(/上传后未取得微信图片地址/)
    expect(() => requireWechatImageUrl({ url: 'media_id_only' })).toThrow(/上传后未取得微信图片地址/)
    expect(() => requireWechatImageUrl({ url: 'https://example.com/a.png' })).toThrow(/上传后未取得微信图片地址/)
    expect(() => requireWechatImageUrl({ url: 'data:image/png;base64,AAAA' })).toThrow(
      /上传后未取得微信图片地址/,
    )
  })

  it('缺图按来源去重按文档顺序报告，空白背景不触发未定义结果', async () => {
    const missingA = missingRef('missing-a.png')
    const missingB = missingRef('missing-b.png')
    const html = [
      `<img src="${missingA}">`,
      `<section style="background-image:url(${missingA})">bg</section>`,
      `<svg><image href="${missingB}"></image><image xlink:href="${missingA}"></image></svg>`,
      `<section style="background-image:url()">blank</section>`,
      `<img>`,
    ].join('')

    const result = await relocateExternalImages(html, unreachableClient(), {
      resolveLocal: resolveLocalFile,
      concurrency: 2,
    })

    expect(result.uploaded).toEqual([])
    expect(result.failed.map((item) => item.src)).toEqual([missingA, missingB, 'img'])
    expect(result.failed[0]?.reason).toContain('无法读取本地图片')
    expect(result.failed[1]?.reason).toContain('无法读取本地图片')
    expect(result.failed[2]?.reason).toContain('正文图片没有地址')
    expect(result.html).toContain(missingA)
    expect(result.html).toContain(missingB)
  })

  it('checkOnly 只检查不上传，保留原 HTML，真实本地素材与缺地址按顺序报告', async () => {
    const mark = assetRef('logo-mark.png')
    const mono = assetRef('logo-mono.png')
    const lockup = assetRef('logo-lockup.png')
    let resolverCalls = 0
    const html =
      `<img src="${mark}">` +
      `<section style="background-image:url(${mono})">x</section>` +
      `<svg><image href="${lockup}"></image></svg>` +
      `<img>` +
      `<img src="https://mmbiz.qpic.cn/ok.png">` +
      `<section style="background-image:url()">blank</section>`

    const result = await relocateExternalImages(html, unreachableClient(), {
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
  })

  it('publishDraft 在缺图与关闭搬运时于封面和建稿前抛 DraftImageError', async () => {
    const client = unreachableClient()
    const missingA = missingRef('missing-cover-block.png')
    let caught: unknown
    try {
      await publishDraft(client, {
        title: '缺图阻断',
        content: `<img src="${missingA}">`,
        coverImage: assetRef('logo-lockup.png'),
        resolveLocal: resolveLocalFile,
        concurrency: 2,
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(DraftImageError)
    expect((caught as Error).message).toContain('missing-cover-block.png')
    expect((caught as Error).message).toContain('未建稿')

    let closedError: unknown
    try {
      await publishDraft(client, {
        title: '关闭搬运',
        content: `<img src="${assetRef('logo-mark.png')}">`,
        relocate: false,
        resolveLocal: resolveLocalFile,
      })
    } catch (error) {
      closedError = error
    }
    expect(closedError).toBeInstanceOf(DraftImageError)
    expect((closedError as Error).message).toContain('开启自动上传')
  })

  it('非法并发数立即报错', async () => {
    const client = unreachableClient()
    await expect(relocateExternalImages('<p>无图</p>', client, { concurrency: 0 })).rejects.toThrow(
      /并发数必须是正整数/,
    )
    await expect(runWithConcurrency([1, 2], 1.5, async (value) => value)).rejects.toThrow(/并发数必须是正整数/)
  })
})
