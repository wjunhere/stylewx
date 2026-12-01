/**
 * `verify-release.mjs` 的回查闸门自测。
 *
 * 这个闸门本身出错时最难被发现：它要么把「npm 传播慢」判成「发布失败」（0.8.1 / 0.8.2 各来一次，
 * 逼人手工核对 + 重跑），要么反过来把「真的没发出去」放过去。所以两头都要有用例钉住：
 *
 *   · 慢 → 等，最终通过（轮询 / 退避 / 复核窗口都要真的在等）
 *   · 精确端点长期 404 但 packument 就绪 → 通过（@stylewx/api@0.5.0 那种形态）
 *   · 真的没有 → exit 1，且失败信息能指导人（包名 + 实际等待时长 + `npm view` 手工核对）
 *
 * 跑法：node --test scripts/ci/verify-release.test.mjs（CI 里由 ci.yml 的 release-check job 跑）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  REGISTRY_DEFAULTS,
  checkRegistry,
  formatSpan,
  readRegistryOptions,
  waitForVersions,
} from './verify-release.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const scriptPath = join(repoRoot, 'scripts/ci/verify-release.mjs')
const repoVersion = JSON.parse(readFileSync(join(repoRoot, 'packages/theme/package.json'), 'utf8')).version

/** 快得能跑测试、又能真的走完「轮询 → 复核」两段的配置。 */
const fastOptions = (overrides = {}) => ({
  ...REGISTRY_DEFAULTS,
  budgetMs: 300,
  firstIntervalMs: 5,
  maxIntervalMs: 10,
  finalCheckMs: 200,
  ...overrides,
})

/**
 * 桩 registry：按 URL 路径决定回什么。
 *
 * `route.reply(path)` 返回对象 → 200 + JSON；返回 null → 404。
 * 桩的就是 registry 这一层（网络边界），被测的仍是脚本自己的判断逻辑。
 */
function scriptedFetch(routes) {
  const calls = []
  const impl = async (url) => {
    const path = decodeURIComponent(new URL(url).pathname)
    calls.push(path)
    const route = routes.find((it) => it.match(path))
    const reply = route?.reply(path) ?? null
    if (!reply) return { ok: false, status: 404, json: async () => ({ error: 'not found' }) }
    return { ok: true, status: 200, json: async () => reply }
  }
  impl.calls = calls
  return impl
}

const exactPath = (name, version) => `/${name}/${version}`
const packumentPath = (name) => `/${name}`

test('慢包：第 3 轮才出现，仍算通过，并记下它等了多久', async () => {
  const pkg = { name: '@stylewx/service', version: '0.8.1' }
  let hits = 0
  const fetchImpl = scriptedFetch([
    {
      match: (path) => path === exactPath(pkg.name, pkg.version),
      reply: () => (++hits >= 3 ? { name: pkg.name, version: pkg.version } : null),
    },
  ])

  const result = await checkRegistry([pkg], { options: fastOptions(), fetchImpl, log: () => {} })

  assert.deepEqual(result.missing, [])
  assert.equal(result.live.get(pkg.name).via, 'exact')
  assert.ok(hits >= 3, `应至少轮询 3 次，实际 ${hits} 次`)
})

test('一个包慢不拖累其它包：先到的先记下，不再重复查', async () => {
  const fast = { name: '@stylewx/core', version: '0.9.0' }
  const slow = { name: '@stylewx/mcp-server', version: '0.9.0' }
  let slowHits = 0
  const fetchImpl = scriptedFetch([
    { match: (path) => path === exactPath(fast.name, fast.version), reply: () => ({ version: fast.version }) },
    {
      match: (path) => path === exactPath(slow.name, slow.version),
      reply: () => (++slowHits >= 2 ? { version: slow.version } : null),
    },
  ])

  const result = await checkRegistry([fast, slow], { options: fastOptions(), fetchImpl, log: () => {} })

  assert.deepEqual(result.missing, [])
  const fastCalls = fetchImpl.calls.filter((path) => path === exactPath(fast.name, fast.version))
  assert.equal(fastCalls.length, 1, '已可见的包不该被重复查询')
  assert.ok(slowHits >= 2)
})

test('精确端点长期 404 但 packument 已就绪 → 复核窗口确认可见，不算失败', async () => {
  const pkg = { name: '@stylewx/api', version: '0.5.0' }
  const fetchImpl = scriptedFetch([
    { match: (path) => path === exactPath(pkg.name, pkg.version), reply: () => null },
    {
      match: (path) => path === packumentPath(pkg.name),
      reply: () => ({ versions: { '0.5.0': {} }, 'dist-tags': { latest: '0.4.2' } }),
    },
  ])

  const result = await checkRegistry([pkg], { options: fastOptions(), fetchImpl, log: () => {} })

  assert.deepEqual(result.missing, [])
  assert.equal(result.live.get(pkg.name).via, 'packument')
})

test('dist-tags.latest 命中也算可见（版本被提升为 latest 但 versions 还没复制过来）', async () => {
  const pkg = { name: '@stylewx/theme', version: '0.5.0' }
  const fetchImpl = scriptedFetch([
    { match: (path) => path === exactPath(pkg.name, pkg.version), reply: () => null },
    { match: (path) => path === packumentPath(pkg.name), reply: () => ({ 'dist-tags': { latest: '0.5.0' } }) },
  ])

  const result = await checkRegistry([pkg], { options: fastOptions(), fetchImpl, log: () => {} })

  assert.deepEqual(result.missing, [])
  assert.equal(result.live.get(pkg.name).via, 'packument')
})

test('真的没发出去：预算 + 复核都查不到，报成 missing 并带上实际等待时长', async () => {
  const pkg = { name: '@stylewx/validator', version: '0.7.2' }
  const fetchImpl = scriptedFetch([]) // 任何路径都 404

  const result = await checkRegistry([pkg], { options: fastOptions({ budgetMs: 100, finalCheckMs: 60 }), fetchImpl, log: () => {} })

  assert.equal(result.live.size, 0)
  assert.equal(result.missing.length, 1)
  assert.equal(result.missing[0].pkg.name, pkg.name)
  assert.ok(result.missing[0].waitedMs >= 100, `等待时长应覆盖预算，实际 ${result.missing[0].waitedMs}ms`)
})

test('预算确实在等：waitForVersions 花了至少一个预算周期才放弃', async () => {
  const pkg = { name: '@stylewx/core', version: '9.9.9' }
  const startedAt = Date.now()
  const result = await waitForVersions([pkg], {
    options: fastOptions({ budgetMs: 120, firstIntervalMs: 40, maxIntervalMs: 40 }),
    fetchImpl: scriptedFetch([]),
    log: () => {},
    startedAt,
  })
  assert.equal(result.pending.length, 1)
  assert.ok(result.waitedMs >= 120, `应至少等满预算 120ms，实际 ${result.waitedMs}ms`)
})

test('默认预算必须明显大于实测尾部（0.8.1 最慢 297s），退回 240s 就是重新引入误报', () => {
  assert.ok(
    REGISTRY_DEFAULTS.budgetMs >= 600_000,
    `精确端点预算不该低于 10 分钟，实际 ${REGISTRY_DEFAULTS.budgetMs}ms（见 docs/design/pitfalls.md §22.9）`,
  )
  assert.ok(REGISTRY_DEFAULTS.finalCheckMs >= 60_000, '复核窗口不该短于 1 分钟')
  assert.equal(REGISTRY_DEFAULTS.registryUrl, 'https://registry.npmjs.org')
})

test('readRegistryOptions：默认值 / 环境变量覆盖 / 非法值就地报错', () => {
  assert.deepEqual(readRegistryOptions({}), REGISTRY_DEFAULTS)
  const custom = readRegistryOptions({
    VERIFY_REGISTRY_URL: 'http://127.0.0.1:4873/',
    VERIFY_REGISTRY_TIMEOUT_MS: '1234',
    VERIFY_REGISTRY_FINAL_CHECK_MS: '0',
  })
  assert.equal(custom.registryUrl, 'http://127.0.0.1:4873')
  assert.equal(custom.budgetMs, 1234)
  assert.equal(custom.finalCheckMs, 0)
  assert.throws(() => readRegistryOptions({ VERIFY_REGISTRY_TIMEOUT_MS: '十分钟' }), /VERIFY_REGISTRY_TIMEOUT_MS/)
})

test('formatSpan：秒 / 分秒两种写法', () => {
  assert.equal(formatSpan(0), '0s')
  assert.equal(formatSpan(59_400), '59s')
  assert.equal(formatSpan(60_000), '1min')
  assert.equal(formatSpan(297_000), '4min57s')
})

/* ─────────────── 端到端：真跑子进程，对着本地桩 registry 验退出码 ─────────────── */

/**
 * 起一个本地桩 registry。`serve({ name, version })` 返回 false 就 404。
 * 精确端点回 `{version}`（脚本只看这个字段），packument 回带 repo 当前版本的最小文档。
 */
async function startFakeRegistry(serve) {
  const server = createServer((req, res) => {
    const parts = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname).split('/').filter(Boolean)
    const version = parts.length > 2 ? parts.at(-1) : undefined
    const name = (version ? parts.slice(0, -1) : parts).join('/')
    if (!serve({ name, version })) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end('{"error":"not found"}')
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify(
        version
          ? { name, version }
          : { versions: { [repoVersion]: {} }, 'dist-tags': { latest: repoVersion } },
      ),
    )
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address()
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise((done) => server.close(done)) }
}

function runCli(env) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [scriptPath, '--check-registry'], {
      cwd: repoRoot,
      env: {
        ...process.env,
        VERIFY_REGISTRY_TIMEOUT_MS: '600',
        VERIFY_REGISTRY_INTERVAL_MS: '20',
        VERIFY_REGISTRY_MAX_INTERVAL_MS: '40',
        VERIFY_REGISTRY_FINAL_CHECK_MS: '260',
        ...env,
      },
    })
    let out = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    child.stderr.on('data', (chunk) => (out += chunk))
    child.on('close', (code) => done({ code, out }))
  })
}

test('E2E：9 个包都在 → exit 0', async () => {
  const registry = await startFakeRegistry(() => true)
  try {
    const { code, out } = await runCli({ VERIFY_REGISTRY_URL: registry.url })
    assert.equal(code, 0, out)
    assert.match(out, /发布前置校验通过/)
    assert.match(out, /✓ @stylewx\/core@/)
  } finally {
    await registry.close()
  }
})

test('E2E：包真的没上 registry → exit 1，且指出是哪个包、该怎么手工核对', async () => {
  const registry = await startFakeRegistry(({ name }) => name !== '@stylewx/mcp-server')
  try {
    const { code, out } = await runCli({ VERIFY_REGISTRY_URL: registry.url })
    assert.equal(code, 1, out)
    assert.match(out, /✗ @stylewx\/mcp-server@\S+/) // 点名到具体包和版本
    assert.match(out, /npm view @stylewx\/mcp-server@\S+ version/) // 给出手工核对动作
    assert.match(out, /等了 \d+s/) // 给出实际等待时长
    assert.doesNotMatch(out, /不是「刚发完还在处理」/) // 旧的那句误导性文案必须消失
  } finally {
    await registry.close()
  }
})
