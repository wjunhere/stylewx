/**
 * stdio 端到端冒烟脚本：
 * 1) 以 stdio 模式启动 stylewx MCP Server 真实进程；
 * 2) 对 STYLEWX_MCP_TOOLSET 未设置 / lean / slim / full 逐项用官方 Client 连接，
 *    校验 listTools 清单、关键调用、隐藏工具拒绝与握手版本；
 * 3) 不配置微信/LLM 凭据，不访问外部服务。
 *
 * 运行：`pnpm --filter @stylewx/mcp-server exec node scripts/smoke-stdio.mjs`
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const serverEntry = resolve(__dirname, '../dist/index.js')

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

const MODES = [
  { label: '未设置（默认 lean）', value: undefined, expect: 'lean' },
  { label: 'lean', value: 'lean', expect: 'lean' },
  { label: 'slim（等价别名）', value: 'slim', expect: 'lean' },
  { label: 'full', value: 'full', expect: 'full' },
]

function assert(cond, msg) {
  if (!cond) throw new Error('断言失败：' + msg)
}

function childEnv(toolset) {
  const env = { ...process.env }
  for (const key of [
    'STYLEWX_MCP_TOOLSET',
    'WECHAT_APP_ID',
    'WECHAT_APP_SECRET',
    'WECHAT_API_BASE',
    'LLM_BASE_URL',
    'LLM_API_KEY',
    'LLM_MODEL',
    'LLM_API_STYLE',
  ]) {
    delete env[key]
  }
  if (toolset !== undefined) env.STYLEWX_MCP_TOOLSET = toolset
  return env
}

function textOf(result) {
  return (result.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('')
}

async function runMode(mode, expectedVersion) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry, '--transport', 'stdio'],
    env: childEnv(mode.value),
  })
  const client = new Client({ name: 'smoke', version: '0.0.0' })
  await client.connect(transport)
  try {
    const { tools } = await client.listTools()
    const names = tools.map((t) => t.name).sort()
    const expected = mode.expect === 'lean' ? LEAN_TOOLS : FULL_TOOLS
    assert(
      JSON.stringify(names) === JSON.stringify(expected),
      `${mode.label} 工具清单不符：期望 ${expected.length} 个，实际 ${names.length} 个（${names.join(', ')}）`,
    )
    if (mode.expect === 'lean') {
      const serialized = JSON.stringify(tools)
      for (const hidden of HIDDEN_TOOLS) {
        assert(!serialized.includes(hidden), `lean 定义不应提及隐藏工具 ${hidden}`)
      }
    }

    // 握手元数据：每次 push 都跑的真实进程 + 真实 Client，所以这里顺手守住版本号。
    // 曾经 SERVER_VERSION 硬编码成 '0.1.0'，连发三个版本没人发现 —— 就是因为
    // 单测用 in-memory 传输、从不读握手返回值，而本脚本虽然起了真进程却没断言版本。
    const info = client.getServerVersion()
    assert(info?.name === 'stylewx', `serverInfo.name 应为 stylewx，实际 ${info?.name}`)
    assert(
      info?.version === expectedVersion,
      `握手版本 ${info?.version} 与 package.json 的 ${expectedVersion} 不一致`,
    )

    // 关键调用：主题清单 → 片段渲染 → 校验 → 发布无凭据清晰报错
    const themeList = JSON.parse(textOf(await client.callTool({ name: 'list_themes', arguments: {} })))
    assert(themeList.themes.length >= 6, 'list_themes 应返回 ≥6 套主题')

    const fragment = await client.callTool({
      name: 'render_fragment',
      arguments: { markdown: '# 标题\n\n正文段落。', theme: 'tech-minimal', includeScreenshot: false },
    })
    assert(fragment.isError !== true, `render_fragment 失败：${textOf(fragment)}`)
    const fragmentData = JSON.parse(textOf(fragment))
    assert(fragmentData.validation.pass === true, 'render_fragment 校验应通过')
    assert(!String(fragmentData.html ?? '').includes('<style'), 'render 输出不应含 <style>')

    const val = await client.callTool({
      name: 'validate_article',
      arguments: { html: '<section><script>x</script></section>' },
    })
    const valData = JSON.parse(textOf(val))
    assert(valData.report.pass === false, '含 script 应校验失败')

    const pub = await client.callTool({ name: 'publish_draft', arguments: { title: 'x', html: '<p>a</p>' } })
    assert(pub.isError === true, '无微信凭据发布应返回 error')
    const pubData = JSON.parse(textOf(pub))
    assert(pubData.error.code === 'missing_wechat_credential', '错误码应为 missing_wechat_credential')

    if (mode.expect === 'lean') {
      // 隐藏工具不可调用：MCP 返回 Tool ... not found，绝不隐式回退到完整工具集。
      for (const hidden of HIDDEN_TOOLS) {
        const res = await client.callTool({ name: hidden, arguments: {} })
        assert(res.isError === true, `${mode.label} 下隐藏工具 ${hidden} 应被拒绝`)
        assert(
          textOf(res).includes(`Tool ${hidden} not found`),
          `${mode.label} 下 ${hidden} 应返回 not found，实际：${textOf(res).slice(0, 200)}`,
        )
      }
    } else {
      // full 仍保留完整契约：全量工具可调用，缺 LLM 时返回清晰错误。
      const gen = await client.callTool({ name: 'generate_theme', arguments: { prompt: '科技风' } })
      assert(gen.isError === true, 'full 无 LLM 凭据调用 generate_theme 应返回 error')
      assert(JSON.parse(textOf(gen)).error.code === 'missing_llm_config', '错误码应为 missing_llm_config')
      const analyze = await client.callTool({
        name: 'analyze_article',
        arguments: { markdown: '讲前端框架与性能优化。' },
      })
      assert(JSON.parse(textOf(analyze)).content.type === 'tech', 'full 下 analyze_article 应可用')
    }

    console.log(`[smoke] ${mode.label}: ${names.length} tools ✔ serverInfo=${info.name}@${info.version}`)
  } finally {
    await client.close()
  }
}

async function main() {
  const pkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8'))
  for (const mode of MODES) await runMode(mode, pkg.version)
  console.log('\n[smoke] 全部通过 ✔  stdio MCP Server 在未设置 / lean / slim / full 下均按预期工作。')
}

main().catch((error) => {
  console.error('[smoke] 失败:', error.message)
  process.exit(1)
})
