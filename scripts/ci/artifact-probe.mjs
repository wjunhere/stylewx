// 由 verify-artifact 复制到安装目录执行，所有依赖来自安装产物。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const LEAN_TOOLS = [
  'brand_apply',
  'brand_interview',
  'brand_list',
  'brand_save',
  'list_components',
  'list_themes',
  'publish_draft',
  'render_fragment',
  'render_preview',
  'review_article',
  'save_article',
  'save_theme',
  'tweak_theme',
  'validate_article',
]
const FULL_TOOLS = [
  'analyze_article',
  'brand_apply',
  'brand_attach_assets',
  'brand_delete',
  'brand_doctor',
  'brand_export',
  'brand_import',
  'brand_interview',
  'brand_learn',
  'brand_list',
  'brand_save',
  'brand_validate',
  'delete_component',
  'export_theme',
  'generate_theme',
  'list_components',
  'list_saved_themes',
  'list_themes',
  'publish_draft',
  'render_fragment',
  'render_preview',
  'review_article',
  'save_article',
  'save_component',
  'save_theme',
  'tweak_theme',
  'upload_video',
  'validate_article',
]
const HIDDEN_TOOLS = FULL_TOOLS.filter((name) => !LEAN_TOOLS.includes(name))

function textOf(result) {
  return (result.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('')
}

const client = new Client({ name: 'verify-artifact', version: '0.0.0' })
try {
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ['dist/index.js', '--transport', 'stdio'],
    // 必须显式转发整个环境：SDK 默认只继承少量系统变量，否则模式相关环境变量会被丢掉。
    env: process.env,
  }))
  const info = client.getServerVersion()
  const { tools } = await client.listTools()
  const names = tools.map((tool) => tool.name).sort()
  const isLean = !names.includes('analyze_article')
  assert.deepEqual(names, isLean ? LEAN_TOOLS : FULL_TOOLS)

  if (isLean) {
    const serialized = JSON.stringify(tools)
    for (const hidden of HIDDEN_TOOLS) {
      assert.ok(!serialized.includes(hidden), `lean 定义不应提及隐藏工具 ${hidden}`)
    }
  }

  // 关键调用 1：主题清单
  const themesResult = await client.callTool({ name: 'list_themes', arguments: {} })
  assert.ok(!themesResult.isError, textOf(themesResult))
  const themes = JSON.parse(textOf(themesResult))
  assert.ok(themes.themes.length >= 6)

  // 关键调用 2：海报样例真实渲染（render_fragment 支持关闭截图）
  const markdown = readFileSync(process.argv[2], 'utf8')
  const response = await client.callTool({
    name: 'render_fragment',
    arguments: { markdown, theme: 'magazine', includeHtml: true, includeScreenshot: false },
  })
  assert.ok(!response.isError, textOf(response))
  assert.deepEqual(response.content.map((item) => item.type), ['text'])
  const { html, validation, diagnostics } = JSON.parse(textOf(response))
  assert.deepEqual(diagnostics, [])
  assert.equal(validation.pass, true, JSON.stringify(validation.issues))

  // 样例正文也提到 CSS 属性，只认元素内联声明。
  const declarations = new Set([...html.matchAll(/\sstyle="([^"]*)"/g)]
    .flatMap(([, style]) => style.split(';').map((s) => s.replace(/\s/g, ''))))
  for (const css of ['min-height:420px', 'margin-left:-26px', 'overflow-x:auto']) {
    assert.ok(declarations.has(css), 'poster-layout 缺少内联样式 ' + css)
  }

  // 关键调用 3：校验与无凭据发布的清晰错误
  const validationResult = await client.callTool({
    name: 'validate_article',
    arguments: { html: '<section><script>x</script></section>' },
  })
  assert.equal(JSON.parse(textOf(validationResult)).report.pass, false)

  const publishResult = await client.callTool({
    name: 'publish_draft',
    arguments: { title: 'x', html: '<section><p>正文</p></section>' },
  })
  assert.equal(publishResult.isError, true)
  assert.equal(JSON.parse(textOf(publishResult)).error.code, 'missing_wechat_credential')

  if (isLean) {
    // 隐藏工具必须逐项返回 Tool ... not found，不能隐式回退到完整工具集。
    for (const hidden of HIDDEN_TOOLS) {
      const res = await client.callTool({ name: hidden, arguments: {} })
      assert.equal(res.isError, true, `lean 下隐藏工具 ${hidden} 应被拒绝`)
      assert.ok(textOf(res).includes(`Tool ${hidden} not found`), `lean 下 ${hidden} 应返回 not found`)
    }
  } else {
    // full 模式保留完整契约：隐藏工具可用（无 LLM 凭据时给出明确错误）。
    const gen = await client.callTool({ name: 'generate_theme', arguments: { prompt: '科技风' } })
    assert.equal(gen.isError, true)
    assert.equal(JSON.parse(textOf(gen)).error.code, 'missing_llm_config')
    const analyze = await client.callTool({
      name: 'analyze_article',
      arguments: { markdown: '讲前端框架与性能优化。' },
    })
    assert.equal(JSON.parse(textOf(analyze)).content.type, 'tech')
  }

  console.log(JSON.stringify({
    info,
    tools,
    summary: { lean: isLean, toolCount: names.length, hiddenChecked: isLean ? HIDDEN_TOOLS.length : 0 },
  }))
} finally {
  await client.close()
}
