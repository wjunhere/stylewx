#!/usr/bin/env node
/**
 * verify-artifact.mjs —— 发布前「装产物真跑」闸门。
 *
 * ── 为什么需要这一步 ─────────────────────────────────────────────────────
 * `pnpm test` 跑的是 TypeScript 源码 + in-memory 传输；`check:pack` 只校验
 * tarball 的**文件清单**。两者都不检查**发布产物的行为**。
 *
 * 0.4.0 就是这么漏的：单测 22 个全绿、产物校验通过、dry-run 发布成功，
 * 但 `initialize` 握手返回的 serverInfo.version 是硬编码的 '0.1.0'，
 * 与包版本对不上——连发三个版本都没人发现，因为**没有任何测试读过握手返回值**。
 *
 * 所以这里做真实路径的端到端验证：
 *   1) 用 pnpm pack 打出真实 tarball（不经过 registry）
 *   2) 在临时目录安装本次打包的内部依赖和 MCP，第三方依赖可能需要联网
 *   3) 连真实 stdio Client，校验握手、工具清单和海报渲染
 *   4) 顺带校验 /editor 是自包含的（品牌令牌在、无外部 CDN、favicon 内联）
 *
 * 用法：
 *   node scripts/ci/verify-artifact.mjs                 # 校验 @stylewx/mcp-server
 *   node scripts/ci/verify-artifact.mjs --keep          # 保留临时目录（排查用）
 *
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync, readFileSync, copyFileSync } from 'node:fs'
import { installArtifact } from './install-artifact.mjs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const keep = process.argv.includes('--keep')

const failures = []
const note = (m) => console.log('  ' + m)
const pass = (m) => console.log('  ✓ ' + m)
const fail = (m) => {
  failures.push(m)
  console.log('  ✗ ' + m)
}

const pkgDir = join(repoRoot, 'apps/mcp-server')
const manifest = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
const expectedVersion = manifest.version

console.log(`verify-artifact: 校验 ${manifest.name}@${expectedVersion} 的真实发布产物\n`)

const work = mkdtempSync(join(tmpdir(), 'stylewx-verify-'))
if (keep) console.log('临时目录保留于：' + work)
else process.on('exit', () => rmSync(work, { recursive: true, force: true }))
const pkgRoot = installArtifact(repoRoot, work, manifest)
const env = { ...process.env, HOME: work, USERPROFILE: work }
for (const key of Object.keys(env)) {
  if (/^(STYLEWX_|WECHAT_|LLM_|NODE_PATH$)/i.test(key)) delete env[key]
}

/* ── 3. 产物结构 ─────────────────────────────────────────────────────── */
console.log('\n产物结构')
const packedManifest = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'))
packedManifest.version === expectedVersion
  ? pass(`包内版本一致：${packedManifest.version}`)
  : fail(`包内版本不一致：${packedManifest.version} ≠ ${expectedVersion}`)

for (const rel of ['dist/index.js', 'editor.html', 'LICENSE', 'README.md', 'TOOLSET.md']) {
  existsSync(join(pkgRoot, rel)) ? pass(`包含 ${rel}`) : fail(`缺少 ${rel}`)
}
if (existsSync(join(pkgRoot, 'TOOLSET.md'))) {
  const toolsetDoc = readFileSync(join(pkgRoot, 'TOOLSET.md'), 'utf8')
  toolsetDoc.includes('STYLEWX_MCP_TOOLSET') && toolsetDoc.includes('full')
    ? pass('TOOLSET.md 随包发布且含工具集说明')
    : fail('TOOLSET.md 缺少 STYLEWX_MCP_TOOLSET / full 说明')
}

/* ── 4. 握手真跑 ─────────────────────────────────────────────────────── */
console.log('\n真跑 stdio server（真实进程 + 真实 Client）')

// 从安装目录解析 SDK，避免意外使用仓库里的依赖。
const probeFile = join(pkgRoot, 'verify-probe.mjs')
copyFileSync(new URL('./artifact-probe.mjs', import.meta.url), probeFile)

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
const MODES = [
  { label: '未设置（默认 lean）', value: undefined, expect: 'lean' },
  { label: 'lean', value: 'lean', expect: 'lean' },
  { label: 'slim（等价别名）', value: 'slim', expect: 'lean' },
  { label: 'full', value: 'full', expect: 'full' },
]
const posterPath = join(repoRoot, 'examples/poster-layout.md')
const results = new Map()

for (const mode of MODES) {
  const modeEnv = { ...env }
  if (mode.value !== undefined) modeEnv.STYLEWX_MCP_TOOLSET = mode.value
  try {
    const out = execFileSync(process.execPath, [probeFile, posterPath], {
      env: modeEnv,
      cwd: pkgRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      timeout: 60_000,
    })
    // server 会往 stderr 打日志，stdout 最后一行是探针 JSON
    const line = out.trim().split('\n').filter((l) => l.startsWith('{')).pop()
    if (!line) throw new Error('探针未输出 JSON：' + out.slice(0, 200))
    const result = JSON.parse(line)
    results.set(mode.value ?? 'unset', result)
    const names = result.tools.map((tool) => tool.name).sort()
    const expected = mode.expect === 'lean' ? LEAN_TOOLS : FULL_TOOLS
    JSON.stringify(names) === JSON.stringify(expected)
      ? pass(`${mode.label}：工具清单 ${names.length} 个正确，关键调用与隐藏工具检查通过`)
      : fail(`${mode.label}：工具清单不符，期望 ${expected.length} 个，实际 ${names.length} 个（${names.join(', ')}）`)

    // 0.4.0 漏掉的那条断言：每个模式都读真实握手返回值
    if (result.info?.name === 'stylewx' && result.info?.version === expectedVersion) {
      pass(`${mode.label}：serverInfo = ${result.info.name}@${result.info.version}`)
    } else {
      fail(`${mode.label}：serverInfo 异常 ${JSON.stringify(result.info)}，期望 stylewx@${expectedVersion}`)
    }
    if (result.info?.version === 'dev') {
      fail('serverInfo.version 回退成了 "dev"，说明产物里读不到 package.json')
    }
  } catch (error) {
    fail(`${mode.label} 起产物进程失败：${error.stderr?.toString().slice(0, 600) ?? error.message}`)
  }
}

const leanResults = ['unset', 'lean', 'slim'].map((key) => results.get(key)).filter(Boolean)
if (
  leanResults.length === 3 &&
  leanResults.every((item) => JSON.stringify(item.tools) === JSON.stringify(leanResults[0].tools))
) {
  pass('未设置 / lean / slim 的 listTools 定义逐项一致（等价别名）')
} else {
  fail('未设置 / lean / slim 的 listTools 定义不一致')
}
const fullResult = results.get('full')
if (fullResult && JSON.stringify(fullResult.tools) !== JSON.stringify(leanResults[0]?.tools)) {
  pass('full 与 lean 工具定义不同（完整 28 工具）')
} else if (fullResult) {
  fail('full 的 listTools 定义与 lean 相同，完整工具集未生效')
}

/* ── 4a. HTTP 真跑：同一工具集契约 ───────────────────────────────────── */
console.log('\n真跑 Streamable HTTP server（真实进程 + 真实 Client）')
const httpProbeFile = join(pkgRoot, 'verify-http-probe.mjs')
copyFileSync(new URL('./artifact-http-probe.mjs', import.meta.url), httpProbeFile)
const httpResults = new Map()
for (const mode of MODES) {
  const modeEnv = { ...env }
  if (mode.value !== undefined) modeEnv.STYLEWX_MCP_TOOLSET = mode.value
  try {
    const out = execFileSync(process.execPath, [httpProbeFile], {
      env: modeEnv,
      cwd: pkgRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      timeout: 60_000,
    })
    const line = out.trim().split('\n').filter((l) => l.startsWith('{')).pop()
    if (!line) throw new Error('HTTP 探针未输出 JSON：' + out.slice(0, 200))
    const result = JSON.parse(line)
    httpResults.set(mode.value ?? 'unset', result)
    const expected = mode.expect === 'lean' ? LEAN_TOOLS : FULL_TOOLS
    JSON.stringify(result.tools) === JSON.stringify(expected)
      ? pass(`${mode.label}（HTTP）：工具清单 ${result.tools.length} 个正确，关键调用与隐藏工具检查通过`)
      : fail(`${mode.label}（HTTP）：工具清单不符，实际 ${result.tools.length} 个（${result.tools.join(', ')}）`)
    const stdio = results.get(mode.value ?? 'unset')
    if (stdio && JSON.stringify(stdio.tools.map((tool) => tool.name).sort()) === JSON.stringify(result.tools)) {
      pass(`${mode.label}（HTTP）：与 stdio 工具清单一致`)
    } else if (stdio) {
      fail(`${mode.label}（HTTP）：与 stdio 工具清单不一致`)
    }
  } catch (error) {
    fail(`${mode.label}（HTTP）起产物进程失败：${error.stderr?.toString().slice(0, 600) ?? error.message}`)
  }
}

/* ── 4b. 非法工具集值：所有入口启动即失败 ─────────────────────────────── */
console.log('\n非法 STYLEWX_MCP_TOOLSET 启动检查')
const bogusEnv = { ...env, STYLEWX_MCP_TOOLSET: 'tiny' }
for (const [label, args] of [
  ['stdio', ['dist/index.js', '--transport', 'stdio']],
  ['http', ['dist/index.js', '--transport', 'http', '--port', '0']],
]) {
  try {
    const out = execFileSync(process.execPath, args, {
      cwd: pkgRoot,
      env: bogusEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      timeout: 15_000,
    })
    fail(`${label} 非法值未失败：${out.slice(0, 200)}`)
  } catch (error) {
    const stderr = String(error.stderr ?? '')
    if (error.status !== 0 && stderr.includes('STYLEWX_MCP_TOOLSET')) {
      pass(`${label} 非法值启动立即退出（code ${error.status}）`)
    } else {
      fail(`${label} 非法值失败输出不符：code=${error.status} stderr=${stderr.slice(0, 300)}`)
    }
  }
}

if (results.size) note(`已核验模式（stdio + HTTP）：${MODES.map((mode) => mode.label).join(' / ')}`)

/* ── 5. 编辑器自包含 ─────────────────────────────────────────────────── */
console.log('\n编辑器产物')
const editorPath = join(pkgRoot, 'editor.html')
if (existsSync(editorPath)) {
  const html = readFileSync(editorPath, 'utf8')

  const TOKENS = ['--bg', '--surface', '--fg', '--muted', '--border', '--accent']
  const missingTokens = TOKENS.filter((t) => !new RegExp(`${t}\\s*:\\s*oklch\\(`).test(html))
  missingTokens.length === 0
    ? pass('六令牌齐备且为 oklch')
    : fail(`编辑器缺少令牌：${missingTokens.join(', ')}`)

  if (/rel="icon" href="data:image\/svg\+xml/.test(html)) {
    pass('favicon 内联（/editor 是独立页面）');
  } else {
    fail('favicon 不是内联 data URI');
  }

  // 自包含指「资源加载」不能指向网络；导航链接（页脚 GitHub）不算，离线只是不跳转。
  const externals = [...html.matchAll(/<(?!a\b)[a-z][^>]*\b(?:src|href)="(https?:\/\/[^"#]+)"/g)].map((m) => m[1])
  externals.length === 0
    ? pass('无外部 CDN 依赖（离线可用）')
    : fail(`编辑器存在外部依赖：${externals.slice(0, 3).join(', ')}`)

  // 强调预算：实底蓝只应出现在「发布草稿箱」
  const primaryIds = [...html.matchAll(/class="btn primary"[^>]*id="([^"]+)"/g)].map((m) => m[1])
  primaryIds.length === 1 && primaryIds[0] === 'pubBtn'
    ? pass('实底蓝只有一处：发布草稿箱')
    : fail(`实底蓝按钮应仅为 pubBtn，实际：${primaryIds.join(', ') || '无'}`)
} else {
  fail('editor.html 不在产物里（/editor 会起不来）');
}

/* ── 6. CLI 可执行 ───────────────────────────────────────────────────── */
// 为什么单独跑一道：verify-pack 只检查 `dist/cli.js` **在不在**，从没真跑过它。
// 实测撞到过：手工 `npm install` 单个 tarball 时解析到了 registry 上的旧 service，
// CLI 一跑就 `does not provide an export named 'attachBrandAssets'` —— 而当时所有闸门全绿。
// 单测跑的是 TS 源码，产物里这份 dist/cli.js 只有真跑才算验过（铁律④）。
console.log('\nCLI 产物')
const cliPath = join(pkgRoot, 'dist/cli.js')
if (!existsSync(cliPath)) {
  fail('dist/cli.js 不在产物里（`stylewx` 命令会 404）')
} else {
  /** 跑 CLI，返回 { code, stdout, stderr }。 */
  const runCli = (argv) => {
    try {
      const stdout = execFileSync(process.execPath, [cliPath, ...argv], {
        env,
        encoding: 'utf8',
        cwd: pkgRoot,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      return { code: 0, stdout, stderr: '' }
    } catch (error) {
      return { code: error.status ?? -1, stdout: error.stdout ?? '', stderr: error.stderr ?? '' }
    }
  }

  // 1) `brand doctor --json` 是本包的闸门命令，必须跑得起来
  const doctor = runCli(['brand', 'doctor', '--json'])
  let doctorOk = null
  try {
    doctorOk = JSON.parse(doctor.stdout).ok
  } catch {
    doctorOk = null
  }
  if (doctorOk === null) {
    fail(`\`stylewx brand doctor --json\` 没吐出可解析的 JSON（退出码 ${doctor.code}）：${(doctor.stdout + doctor.stderr).slice(0, 300)}`)
  } else if (doctor.code !== (doctorOk ? 0 : 1)) {
    // 退出码是闸门的意义所在：CI 靠它拦发布，对不上就等于闸门失效
    fail(`brand doctor 退出码 ${doctor.code} 与报告 ok=${doctorOk} 不一致`)
  } else {
    pass(`\`stylewx brand doctor\` 可跑且退出码正确（${doctor.code}）`)
  }

  // 2) 纯本地子命令（不依赖品牌档案存在）
  const list = runCli(['brand', 'list', '--json'])
  if (list.code !== 0 || !Array.isArray(JSON.parse(list.stdout || 'null')?.brands)) {
    fail(`\`stylewx brand list --json\` 失败（退出码 ${list.code}）：${(list.stdout + list.stderr).slice(0, 200)}`)
  } else {
    pass('`stylewx brand list` 可跑')
  }

  // 3) 用法问题的退出码是 2（写脚本的人靠它区分「用法错」与「执行失败」）
  const noArgs = runCli([])
  if (noArgs.code === 2) pass('无参数时以 2 退出（用法问题）')
  else fail(`无参数应退出码 2，实际 ${noArgs.code}`)
}

/* ── 收尾 ────────────────────────────────────────────────────────────── */

if (failures.length) {
  console.error(`\n✗ ${failures.length} 项未通过：`)
  for (const f of failures) console.error('   ' + f)
  console.error('\n提示：单测全绿不代表产物可用，先修好再发布。')
  process.exit(1)
}
console.log('\n✓ 发布产物验证通过')
