// 由 verify-artifact 复制到安装目录执行，所有依赖来自安装产物。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const client = new Client({ name: 'verify-artifact', version: '0.0.0' })
try {
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ['dist/index.js', '--transport', 'stdio'],
  }))
  const info = client.getServerVersion()
  const { tools } = await client.listTools()
  const markdown = readFileSync(process.argv[2], 'utf8')
  // render_preview 不支持关闭截图。render_fragment 可接收全文并返回 HTML。
  const response = await client.callTool({
    name: 'render_fragment',
    arguments: { markdown, theme: 'magazine', includeHtml: true, includeScreenshot: false },
  })
  assert.ok(!response.isError, response.content[0]?.text)
  assert.deepEqual(response.content.map((item) => item.type), ['text'])
  const { html, validation, diagnostics } = JSON.parse(response.content[0].text)
  assert.deepEqual(diagnostics, [])
  assert.equal(validation.pass, true, JSON.stringify(validation.issues))

  // 样例正文也提到 CSS 属性，只认元素内联声明。
  const declarations = new Set([...html.matchAll(/\sstyle="([^"]*)"/g)]
    .flatMap(([, style]) => style.split(';').map((s) => s.replace(/\s/g, ''))))
  for (const css of ['min-height:420px', 'margin-left:-26px', 'overflow-x:auto']) {
    assert.ok(declarations.has(css), 'poster-layout 缺少内联样式 ' + css)
  }
  console.log(JSON.stringify({ info, tools: tools.map((tool) => tool.name) }))
} finally {
  await client.close()
}
