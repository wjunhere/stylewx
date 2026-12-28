// 由 verify-artifact 复制到安装目录执行，验证真实 Streamable HTTP 入口也遵循同一工具集。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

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

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

function textOf(result) {
  return (result.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('')
}

const port = await freePort()
const child = spawn(process.execPath, ['dist/index.js', '--transport', 'http', '--port', String(port)], {
  cwd: process.cwd(),
  env: process.env,
  stdio: ['ignore', 'ignore', 'pipe'],
})
let stderr = ''
child.stderr.on('data', (chunk) => {
  stderr += String(chunk)
})

async function waitReady(url) {
  const deadline = Date.now() + 20_000
  let last = ''
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`HTTP 服务提前退出：${stderr.slice(0, 500)}`)
    try {
      const res = await fetch(url)
      if (res.ok) return
      last = `HTTP ${res.status}`
    } catch (error) {
      last = error instanceof Error ? error.message : String(error)
    }
    await new Promise((done) => setTimeout(done, 100))
  }
  throw new Error(`HTTP 服务未就绪：${url}（${last}）`)
}

try {
  await waitReady(`http://127.0.0.1:${port}/editor`)
  const client = new Client({ name: 'verify-artifact-http', version: '0.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`))
  await client.connect(transport)
  try {
    const { tools } = await client.listTools()
    const names = tools.map((tool) => tool.name).sort()
    const isLean = !names.includes('analyze_article')
    assert.deepEqual(names, isLean ? LEAN_TOOLS : FULL_TOOLS)
    if (isLean) {
      const serialized = JSON.stringify(tools)
      for (const hidden of HIDDEN_TOOLS) {
        assert.ok(!serialized.includes(hidden), `HTTP lean 定义不应提及隐藏工具 ${hidden}`)
      }
    }
    const themes = JSON.parse(textOf(await client.callTool({ name: 'list_themes', arguments: {} })))
    assert.ok(themes.themes.length >= 6)
    if (isLean) {
      for (const hidden of HIDDEN_TOOLS) {
        const res = await client.callTool({ name: hidden, arguments: {} })
        assert.equal(res.isError, true, `HTTP lean 下隐藏工具 ${hidden} 应被拒绝`)
        assert.ok(textOf(res).includes(`Tool ${hidden} not found`), `HTTP lean 下 ${hidden} 应返回 not found`)
      }
    } else {
      const gen = await client.callTool({ name: 'generate_theme', arguments: { prompt: '科技风' } })
      assert.equal(gen.isError, true)
      assert.equal(JSON.parse(textOf(gen)).error.code, 'missing_llm_config')
    }
    console.log(JSON.stringify({ tools: names, lean: isLean }))
  } finally {
    await client.close()
  }
} finally {
  child.kill('SIGTERM')
  await new Promise((resolve) => {
    if (child.exitCode !== null) return resolve(undefined)
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolve(undefined)
    }, 3000)
    timer.unref?.()
    child.once('exit', () => {
      clearTimeout(timer)
      resolve(undefined)
    })
  })
}
