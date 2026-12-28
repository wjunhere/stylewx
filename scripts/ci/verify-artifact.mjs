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
  if (/^(STYLEWX_|WECHAT_|NODE_PATH$)/i.test(key)) delete env[key]
}

/* ── 3. 产物结构 ─────────────────────────────────────────────────────── */
console.log('\n产物结构')
const packedManifest = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'))
packedManifest.version === expectedVersion
  ? pass(`包内版本一致：${packedManifest.version}`)
  : fail(`包内版本不一致：${packedManifest.version} ≠ ${expectedVersion}`)

for (const rel of ['dist/index.js', 'editor.html', 'LICENSE', 'README.md']) {
  existsSync(join(pkgRoot, rel)) ? pass(`包含 ${rel}`) : fail(`缺少 ${rel}`)
}

/* ── 4. 握手真跑 ─────────────────────────────────────────────────────── */
console.log('\n真跑 stdio server（真实进程 + 真实 Client）')

// 从安装目录解析 SDK，避免意外使用仓库里的依赖。
const probeFile = join(pkgRoot, 'verify-probe.mjs')
copyFileSync(new URL('./artifact-probe.mjs', import.meta.url), probeFile)

let result
try {
  const out = execFileSync(process.execPath, [probeFile, join(repoRoot, 'examples/poster-layout.md')], {
    env,
    cwd: pkgRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    timeout: 60_000,
  })
  // server 会往 stdout 打日志，取最后一行 JSON
  const line = out.trim().split('\n').filter((l) => l.startsWith('{')).pop()
  result = JSON.parse(line)
  pass('render_fragment 海报结构正确，诊断为空，校验通过，无截图')
} catch (error) {
  fail(`起产物进程失败：${error.stderr?.toString().slice(0, 600) ?? error.message}`);
}

if (result) {
  note(`serverInfo = ${JSON.stringify(result.info)}`);

  // 这就是 0.4.0 漏掉的那条断言
  if (result.info?.name === 'stylewx') pass('serverInfo.name = stylewx')
  else fail(`serverInfo.name 应为 stylewx，实际 ${result.info?.name}`)

  if (result.info?.version === expectedVersion) {
    pass(`serverInfo.version 与 package.json 一致（${expectedVersion}）`);
  } else {
    fail(`serverInfo.version = ${result.info?.version} ≠ package.json 的 ${expectedVersion}`);
  }
  if (result.info?.version === 'dev') {
    fail('serverInfo.version 回退成了 "dev"，说明产物里读不到 package.json');
  }

  // 工具能列出来（不锁总数：工具会随版本增加，锁总数只会让闸门变噪音）
  // brand_doctor 单独列进来：它是闸门类工具，产物里少了它，「品牌一致性可检查」这个承诺就没了
  // （而且它是 CLI `stylewx brand doctor` 的同一实现，缺了 CLI 也会断）。
  const REQUIRED = ['list_themes', 'analyze_article', 'render_preview', 'validate_article', 'publish_draft', 'brand_doctor', 'brand_apply']
  const missing = REQUIRED.filter((n) => !result.tools?.includes(n))
  missing.length === 0
    ? pass(`核心工具齐全（共 ${result.tools.length} 个）`)
    : fail(`缺少核心工具：${missing.join(', ')}`)
}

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
