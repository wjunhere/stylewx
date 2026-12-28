import { mkdtempSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { WeChatClient, relocateExternalImages } from '@stylewx/publisher'
import { afterAll, describe, expect, it } from 'vitest'
import { resolveLocalImage } from './local-image.js'
import { publishDraft } from './publish.js'

// 只走真实本地解析；若错误地进入封面上传，无法得到预期的图片错误。
const client = new WeChatClient({ appId: '', appSecret: '', baseUrl: 'http://127.0.0.1:1' })
const dir = mkdtempSync(join(tmpdir(), 'stylewx-images-'))
const missing = pathToFileURL(join(dir, 'missing.png')).href
afterAll(() => rmdirSync(dir))

describe('建稿前检查正文图片', () => {
  it.each([
    `<img src="${missing}">`,
    `<section style="background-image:url(${missing})">封面</section>`,
  ])('真实缺图阻止发布 %s', async (content) => {
    expect(resolveLocalImage(missing)).toBeUndefined()
    await expect(publishDraft(client, { title: '图文', content, resolveLocal: resolveLocalImage }))
      .resolves.toMatchObject({ error: { code: 'draft_image_failed', message: expect.stringContaining('missing.png') } })
  })

  it('关闭搬运仍检查 SVG 和无地址图片', async () => {
    const content = `<svg><image href="${missing}"></image></svg><img>`
    const result = await relocateExternalImages(content, client, { checkOnly: true })
    expect(result.failed.map((item) => item.src)).toEqual([missing, 'img'])
    expect(result.html).toBe(content)
    await expect(publishDraft(client, { title: '图文', content: `<img src="${missing}">`, relocate: false }))
      .resolves.toMatchObject({ error: { code: 'draft_image_failed', message: expect.stringContaining('开启自动上传') } })
  })
})
