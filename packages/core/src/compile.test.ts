import { describe, it, expect } from 'vitest'
import { compileMarkdown, renderMarkdownToHtml, InvalidThemeError } from './render.js'
import { compileMarkdownBody } from './markdown.js'
import { parseComponents } from '@stylewx/components'
import { getPresetTheme } from '@stylewx/theme'
import type { Theme } from '@stylewx/theme'

const theme = getPresetTheme('tech-minimal') as Theme

const nestedArticle = `# 标题

开头段落，带 **加粗**。

::::screen{bg="#0b0f16" pad="20px"}
:::card{title="嵌套卡片"}
卡片正文

:::badge{text="新"}
::::
`

const diagnosticArticle = `:::card{title="正常"}
正文
:::

:::no-such
未知组件里的正文仍然保留
:::

:::card{titel="错参数"}
另一段正文
:::
`

describe('compileMarkdown', () => {
  it('HTML、主题与诊断与 renderMarkdownToHtml 完全一致', () => {
    const compiled = compileMarkdown(nestedArticle, theme)
    const rendered = renderMarkdownToHtml(nestedArticle, theme)
    expect(compiled.html).toBe(rendered.html)
    expect(compiled.theme).toEqual(rendered.theme)
    expect(compiled.diagnostics).toEqual(rendered.diagnostics)
  })

  it('返回的节点树来自同一次解析，可用于复用顶层组件清单', () => {
    const compiled = compileMarkdown(nestedArticle, theme)
    expect(compiled.nodes).toEqual(parseComponents(nestedArticle))
    const topLevelComponents = compiled.nodes
      .filter((node) => node.type === 'component')
      .map((node) => node.name)
    expect(topLevelComponents).toEqual(['screen'])
  })

  it('诊断与组件树在正文编译结果中保持一致', () => {
    const compiled = compileMarkdown(diagnosticArticle, theme)
    const body = compileMarkdownBody(diagnosticArticle)
    expect(compiled.diagnostics?.length).toBeGreaterThan(0)
    expect(compiled.diagnostics).toEqual(body.diagnostics)
    expect(compiled.nodes).toEqual(body.nodes)
    expect(compiled.nodes.filter((node) => node.type === 'component').map((node) => node.name)).toEqual([
      'card',
      'no-such',
      'card',
    ])
  })

  it('同一输入每次编译都返回独立节点树，不做全局缓存', () => {
    const first = compileMarkdown(nestedArticle, theme)
    const second = compileMarkdown(nestedArticle, theme)
    expect(first.html).toBe(second.html)
    expect(first.nodes).toEqual(second.nodes)
    expect(first.nodes).not.toBe(second.nodes)
    expect(first.nodes[0]).not.toBe(second.nodes[0])
  })

  it('非法主题抛出 InvalidThemeError，携带 issues 且消息保持兼容', () => {
    const bad = structuredClone(theme)
    ;(bad.blocks.p as Record<string, string>).position = 'absolute'
    try {
      compileMarkdown('# 标题', bad)
      throw new Error('应当抛出 InvalidThemeError')
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidThemeError)
      const invalid = error as InvalidThemeError
      expect(invalid.issues.length).toBeGreaterThan(0)
      expect(invalid.message).toMatch(/主题不合法，无法渲染/)
      expect(invalid.message).toMatch(/position|过滤/)
    }
  })
})
