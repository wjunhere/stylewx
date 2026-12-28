import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('完整产物通过，移走安装副本的 poster.js 后同一 MCP 探针必须失败', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'artifact-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const env = { ...process.env, TMPDIR: root, TEMP: root, TMP: root }
  const verify = fileURLToPath(new URL('./verify-artifact.mjs', import.meta.url))
  execFileSync(process.execPath, [verify, '--keep'], { env, stdio: 'inherit' })

  const dirs = readdirSync(root).filter((name) => name.startsWith('stylewx-verify-'))
  assert.equal(dirs.length, 1)
  const work = join(root, dirs[0])
  const scope = join(work, 'node_modules/@stylewx')
  const poster = join(scope, 'components/dist/components/poster.js')
  renameSync(poster, poster + '.removed')
  const sample = fileURLToPath(new URL('../../examples/poster-layout.md', import.meta.url))
  const result = spawnSync(process.execPath, ['verify-probe.mjs', sample], {
    cwd: join(scope, 'mcp-server'),
    env: { ...env, HOME: work, USERPROFILE: work },
    encoding: 'utf8',
    timeout: 60_000,
  })
  assert.ifError(result.error)
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /ERR_MODULE_NOT_FOUND/)
  assert.match(result.stderr, /poster\.js/)
})
