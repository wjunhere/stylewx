import { describe, expect, it } from 'vitest'
import { prepareDraftContent } from './publish.js'

describe('发布正文准备', () => {
  const theme = 'tech-minimal'

  it('拒绝空白与未指定主题的 Markdown', async () => {
    await expect(prepareDraftContent({ markdown: '  ', theme })).rejects.toMatchObject({ error: { code: 'missing_content' } })
    await expect(prepareDraftContent({ markdown: '正文' })).rejects.toMatchObject({ error: { code: 'invalid_theme' } })
  })

  it('拦截超出平台长度的搜索词', async () => {
    const markdown = ':::search\n超过八个汉字的搜索关键词\n:::'
    await expect(prepareDraftContent({ markdown, theme })).rejects.toMatchObject({
      error: { code: 'component_error', message: expect.stringContaining('search') },
    })
  })

  it('原始 HTML 同样检查禁用标签', async () => {
    await expect(prepareDraftContent({ content: '<script>1</script>' })).rejects.toMatchObject({
      error: { code: 'validation_failed', message: expect.stringContaining('script') },
    })
  })

  it('正常 Markdown 可发布，HTML 警告不阻断搬运准备', async () => {
    const html = await prepareDraftContent({ markdown: '# 春日\n\n正文', theme })
    expect(html).toContain('春日')
    const content = '<p><img src="assets/photo.png"></p>'
    await expect(prepareDraftContent({ content })).resolves.toBe(content)
  })
})
