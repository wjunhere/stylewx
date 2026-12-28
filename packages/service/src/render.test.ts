import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { COMPONENT_CATALOG, parseComponents } from '@stylewx/components'
import { getPresetTheme } from '@stylewx/theme'
import type { Theme } from '@stylewx/theme'
import { renderFragment, renderPreview } from './render.js'

const theme = getPresetTheme('tech-minimal') as Theme
const posterSample = readFileSync(new URL('./__fixtures__/poster-sample.md', import.meta.url), 'utf8')

function expectedComponents(markdown: string): { name: string; props: Record<string, string> }[] {
  return parseComponents(markdown)
    .filter((node) => node.type === 'component')
    .map((node) => ({ name: node.name, props: { ...node.props } }))
}

async function comparePreviewAndFragment(markdown: string) {
  const fragment = await renderFragment(markdown, theme, {
    includeHtml: true,
    includeScreenshot: false,
    userComponents: {},
  })
  const preview = await renderPreview(markdown, theme, {
    includeScreenshot: false,
    userComponents: {},
  })

  expect(fragment.html).toBe(preview.html)
  expect(fragment.theme).toEqual(preview.theme)
  expect(fragment.validation).toEqual(preview.validation)
  expect(fragment.diagnostics).toEqual(preview.diagnostics)
  expect(fragment.components).toEqual(expectedComponents(markdown))
  return preview
}

describe('renderPreview / renderFragment 共享编译结果', () => {
  it('真实海报稿：HTML、诊断、校验与组件清单一致', { timeout: 30000 }, async () => {
    const preview = await comparePreviewAndFragment(posterSample)
    expect(preview.validation.pass).toBe(true)
    expect(preview.diagnostics).toEqual([])
  })

  it('全部内置组件示例（除需 Chromium 出图的 mermaid）：HTML、诊断与校验一致', { timeout: 120000 }, async () => {
    const examples = COMPONENT_CATALOG.filter((spec) => spec.name !== 'mermaid')
    expect(examples.length).toBeGreaterThanOrEqual(30)
    for (const spec of examples) {
      await comparePreviewAndFragment(spec.example)
    }
  })

  it('带诊断的稿子：两入口返回同一份诊断', { timeout: 30000 }, async () => {
    const markdown = ':::no-such\n正文\n:::\n\n:::card{titel="错"}\n正文\n:::'
    const fragment = await renderFragment(markdown, theme, {
      includeHtml: true,
      includeScreenshot: false,
      userComponents: {},
    })
    const preview = await renderPreview(markdown, theme, {
      includeScreenshot: false,
      userComponents: {},
    })
    expect(fragment.diagnostics?.length).toBeGreaterThan(0)
    expect(fragment.diagnostics).toEqual(preview.diagnostics)
    expect(fragment.html).toBe(preview.html)
    expect(fragment.validation).toEqual(preview.validation)
  })

  it('非法主题在 preview 与 fragment 都返回 invalid_theme', async () => {
    const bad = structuredClone(theme)
    ;(bad.blocks.p as Record<string, string>).position = 'absolute'
    await expect(renderPreview('# x', bad, { includeScreenshot: false })).rejects.toMatchObject({
      error: { code: 'invalid_theme' },
    })
    await expect(renderFragment('# x', bad, { includeScreenshot: false })).rejects.toMatchObject({
      error: { code: 'invalid_theme' },
    })
  })

  it('每次调用重新编译，不共享跨调用的可变结果', async () => {
    const first = await renderFragment(posterSample, theme, { includeScreenshot: false, userComponents: {} })
    const second = await renderFragment(posterSample, theme, { includeScreenshot: false, userComponents: {} })
    expect(first.components).not.toBe(second.components)
    expect(first.diagnostics).not.toBe(second.diagnostics)
    expect(first.components).toEqual(second.components)
    first.components[0]!.props.mutated = 'yes'
    expect(second.components[0]!.props.mutated).toBeUndefined()
  })
})
