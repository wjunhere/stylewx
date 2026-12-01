#!/usr/bin/env node
/**
 * 发布校验（CI 用，只读，不落盘）。
 *
 * 前半部分（默认执行，不发任何网络请求）：
 *
 * 1) 所有**可发布包**（`private !== true`）版本必须一致——本仓是固定版本（fixed versioning）
 *    的 monorepo，包之间用 `workspace:*` 互相依赖，版本一旦分叉就会出现「依赖已发布、
 *    被依赖者没发布」的半截状态（npm 上 @stylewx/api 曾落后到 0.2.2 就是这个原因）。
 * 2) 打 tag 发布时，tag 必须与包版本一致（`v0.3.0` ↔ `0.3.0`），否则 GitHub Release 会指向错版本。
 * 3) 每个可发布包的元数据必须齐全：`license` / `repository.url` / `files` / `publishConfig.access`。
 *    缺少 `files` 会把 src、测试一并塞进 tarball；`access` 缺失会让 scoped 包默认按 restricted 推。
 *
 * 后半部分（`--check-registry`，发布后执行）：确认每个包真的在 npm 上。
 *
 * ## 为什么回查要等十分钟，而不是「等四分钟就判死」
 *
 * npm 对**每个包各走各的异步处理**：`npm publish` 收到 201 时，这个版本的 packument 还没
 * 提交，`/<name>/<version>` 与 `/<name>` 两条路径都会继续 404 一段时间。实测（§22.9）：
 *
 *   · 0.8.1：`pnpm publish` 返回后 41s…297s 之间，9 个包才逐个可见（最慢 @stylewx/service）
 *   · 0.8.2：`pnpm publish` 返回后 32s…248s 之间（最慢 @stylewx/mcp-server）
 *
 * 旧版预算 240s 正好压在实测尾部之内，于是这两次发布都把「还没轮到」判成了「没发出去」：
 * job 变红、tag 与 GitHub Release 没建、日志像真失败，人得手工 `npm view` 核对再重跑。
 *
 * 现在的判据：精确端点 10 分钟预算（实测最慢 297s 的 2 倍）+ 1 分钟复核窗口；复核窗口里
 * 精确端点与 packument（整包文档 / dist-tags）**轮着再试**。两条路径都查不到才 exit 1。
 * 保留 packument 这一路是因为它解决另一种形态：精确端点长期 404 而整包文档已就绪
 * （实测 @stylewx/api@0.5.0）。反之，超时那一刻只查一次 packument 也不够——0.8.1 的
 * @stylewx/service 在超时后 57s 才在**两条路径上同时**出现。
 *
 * ## 用法
 *
 *   node scripts/ci/verify-release.mjs                      # 只校验一致性，不比对 tag
 *   RELEASE_TAG=v0.3.0 node scripts/ci/verify-release.mjs
 *   node scripts/ci/verify-release.mjs --tag v0.3.0
 *   node scripts/ci/verify-release.mjs --check-registry     # 额外核对 npm 上是否真有这个版本
 *
 * 环境变量（都是毫秒；只有测试/调试才需要设）：
 *
 *   VERIFY_REGISTRY_URL                 registry 地址，默认 https://registry.npmjs.org
 *   VERIFY_REGISTRY_TIMEOUT_MS          精确端点轮询总预算，默认 600000（10min）
 *   VERIFY_REGISTRY_INTERVAL_MS         首次轮询间隔，默认 5000（之后按 1.5 倍退避到上限）
 *   VERIFY_REGISTRY_MAX_INTERVAL_MS     轮询间隔上限，默认 60000
 *   VERIFY_REGISTRY_FINAL_CHECK_MS      预算用尽后的复核窗口，默认 60000
 *   VERIFY_REGISTRY_REQUEST_TIMEOUT_MS  单次 HTTP 超时，默认 15000
 *
 * 退出码：0 = 全部通过；1 = 有版本一致性/元数据问题，或有包在等待 + 复核后仍不可见。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const EXPECTED_REPO = 'github.com/wjunhere/stylewx'

/* ═══════════════════════ registry 回查（本段可单测，无顶层副作用） ═══════════════════════ */

/**
 * 回查默认值（毫秒）。改之前先看 docs/design/pitfalls.md §22.9 的实测时间线：
 * 最慢的包在 publish 返回后 297s 才可见，预算必须明显大于它，否则又会把常态当故障。
 */
export const REGISTRY_DEFAULTS = {
  registryUrl: 'https://registry.npmjs.org',
  /** 精确端点轮询总预算。9 个包同时开始轮询，所以这也是这一步的墙钟上限。 */
  budgetMs: 600_000,
  /** 首次轮询间隔，之后按 BACKOFF_FACTOR 倍增，封顶 maxIntervalMs */
  firstIntervalMs: 5_000,
  maxIntervalMs: 60_000,
  /** 预算用尽后的复核窗口：精确端点与 packument 轮着再试，直到用完 */
  finalCheckMs: 60_000,
  /** 单次 HTTP 请求超时 */
  requestTimeoutMs: 15_000,
}

const BACKOFF_FACTOR = 1.5
/** 复核窗口里两次检查之间的上限，免得最后 60s 只查一两轮 */
const FINAL_CHECK_MAX_GAP_MS = 10_000

/** 从环境变量读配置。非法值就地抛错——静默退回默认值会让人以为改了预算。 */
export function readRegistryOptions(env = process.env) {
  const num = (key, fallback) => {
    const raw = env[key]
    if (raw === undefined || raw.trim() === '') return fallback
    const value = Number(raw)
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`${key} 应为非负毫秒数，实际收到：${raw}`)
    }
    return value
  }
  return {
    registryUrl: (env.VERIFY_REGISTRY_URL?.trim() || REGISTRY_DEFAULTS.registryUrl).replace(/\/+$/, ''),
    budgetMs: num('VERIFY_REGISTRY_TIMEOUT_MS', REGISTRY_DEFAULTS.budgetMs),
    firstIntervalMs: num('VERIFY_REGISTRY_INTERVAL_MS', REGISTRY_DEFAULTS.firstIntervalMs),
    maxIntervalMs: num('VERIFY_REGISTRY_MAX_INTERVAL_MS', REGISTRY_DEFAULTS.maxIntervalMs),
    finalCheckMs: num('VERIFY_REGISTRY_FINAL_CHECK_MS', REGISTRY_DEFAULTS.finalCheckMs),
    requestTimeoutMs: num('VERIFY_REGISTRY_REQUEST_TIMEOUT_MS', REGISTRY_DEFAULTS.requestTimeoutMs),
  }
}

/** 毫秒 → 人读时长（`297s` / `4min57s`）。日志与失败信息都用它，避免两种写法混着出现。 */
export function formatSpan(ms) {
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest === 0 ? `${minutes}min` : `${minutes}min${rest}s`
}

const defaultSleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** GET 一个 JSON 端点；非 2xx、超时、网络错误一律返回 undefined（调用方区分不了，也不需要）。 */
async function getJson(url, { options, fetchImpl = fetch, accept }) {
  try {
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(options.requestTimeoutMs),
      ...(accept ? { headers: { Accept: accept } } : {}),
    })
    if (!res.ok) return undefined
    return await res.json()
  } catch {
    return undefined
  }
}

/**
 * 精确端点 `/<name>/<version>`：返回该端点看到的版本号字符串，看不到返回 undefined。
 *
 * 直连 registry 而不调 `npm view`：一是省掉每个包一次进程启动，二是 Windows 上 npm 是
 * `.cmd`，Node 出于安全默认不允许 execFile 直接跑（需 shell:true），跨平台会绊人。
 */
export async function fetchExactVersion(pkg, ctx) {
  const url = `${ctx.options.registryUrl}/${encodeURIComponent(pkg.name)}/${encodeURIComponent(pkg.version)}`
  const data = await getJson(url, ctx)
  return typeof data?.version === 'string' ? data.version : undefined
}

/**
 * packument（整包文档）复核：版本在 `versions` 里，或 dist-tags.latest 就是它。
 *
 * 为什么需要：registry 的 CDN 复制是逐包的，个别时候**精确端点**比整包文档慢很久
 * （实测 @stylewx/api@0.5.0 精确端点长期 404，而 packument 已就绪）。这时包是真实存在的，
 * 判失败会诱导人重发一遍。
 *
 * 返回 true = 已确认可见；false = 文档在但没有这个版本；undefined = 文档本身拉不到（网络/5xx）。
 * 脚本只把前两者分开看，undefined 归入「没确认」——判失败前还剩一个复核窗口可重试。
 */
export async function fetchPackumentPresence(pkg, ctx) {
  const url = `${ctx.options.registryUrl}/${encodeURIComponent(pkg.name)}`
  const data = await getJson(url, { ...ctx, accept: 'application/vnd.npm.install-v1+json' })
  if (!data) return undefined
  return data?.versions?.[pkg.version] != null || data?.['dist-tags']?.latest === pkg.version
}

function backoffInterval(round, options) {
  const grown = options.firstIntervalMs * BACKOFF_FACTOR ** Math.min(round, 20)
  return Math.max(1, Math.round(Math.min(options.maxIntervalMs, grown)))
}

/**
 * 轮询精确端点直到全部可见或预算用尽。
 *
 * 每个包各自记账（谁在第几秒可见），日志因此能直接说「最慢的那个等了多久」——
 * 预算该不该调，靠这个数，不靠猜。所有包从同一时刻开始轮询，所以预算对每个包是一样的；
 * 差别在于**一个包慢不会拖累其它包**：先可见的立刻记下来，不再重复查。
 *
 * 返回 { live: Map<name, waitedMs>, pending: 仍未可见的包, waitedMs: 本轮总耗时 }。
 */
export async function waitForVersions(pkgs, ctx) {
  const { options, fetchImpl = fetch, log = console.log, sleep = defaultSleep, startedAt } = ctx
  const elapsed = () => Date.now() - startedAt
  const live = new Map()
  let pending = [...pkgs]
  let round = 0

  while (pending.length > 0) {
    const checked = await Promise.all(
      pending.map(async (pkg) => ({ pkg, version: await fetchExactVersion(pkg, ctx) })),
    )
    for (const { pkg, version } of checked) {
      if (version === pkg.version) live.set(pkg.name, elapsed())
    }
    pending = checked.filter((it) => it.version !== it.pkg.version).map((it) => it.pkg)
    if (pending.length === 0) break

    const remaining = options.budgetMs - elapsed()
    if (remaining <= 0) break
    const gap = Math.min(backoffInterval(round, options), remaining)
    round += 1
    log(
      `  … ${pending.length} 个包尚未可见（已等 ${formatSpan(elapsed())}，` +
        `${formatSpan(gap)} 后重试；npm 逐个包异步处理上传）`,
    )
    await sleep(gap)
  }
  return { live, pending, waitedMs: elapsed() }
}

/**
 * 预算用尽后的复核窗口：精确端点与 packument 轮着再试，直到 `finalCheckMs` 用完。
 *
 * 为什么两条都再试而不是只查 packument：0.8.1 的 @stylewx/service 是超时后 57s 才在
 * **两条路径上同时**出现的——那一刻单查一次 packument 照样「不可见」，于是被误判成失败。
 *
 * 返回 { confirmed: Map<name, { via, waitedMs }>, missing: 仍然查不到的包 }。
 */
export async function confirmPending(pending, ctx) {
  const { options, log = console.log, sleep = defaultSleep, startedAt } = ctx
  const elapsed = () => Date.now() - startedAt
  const finalStartedAt = Date.now()
  const finalElapsed = () => Date.now() - finalStartedAt
  const confirmed = new Map()
  let still = [...pending]
  let round = 0

  while (still.length > 0) {
    const checked = await Promise.all(
      still.map(async (pkg) => {
        if ((await fetchExactVersion(pkg, ctx)) === pkg.version) return { pkg, via: 'exact' }
        if (await fetchPackumentPresence(pkg, ctx)) return { pkg, via: 'packument' }
        return { pkg, via: undefined }
      }),
    )
    for (const { pkg, via } of checked) {
      if (via) confirmed.set(pkg.name, { via, waitedMs: elapsed() })
    }
    still = checked.filter((it) => !it.via).map((it) => it.pkg)

    const remaining = options.finalCheckMs - finalElapsed()
    if (still.length === 0 || remaining <= 0) break
    const gap = Math.max(1, Math.min(backoffInterval(round, options), FINAL_CHECK_MAX_GAP_MS, remaining))
    round += 1
    log(`  … ${still.length} 个包进入复核窗口（精确端点 + packument），${formatSpan(gap)} 后再试`)
    await sleep(gap)
  }
  return { confirmed, missing: still }
}

/**
 * 发布后回查主编排：先按预算轮询，再进复核窗口，最后给出「谁可见 / 谁缺失」。
 *
 * ctx 可注入 `options` / `fetchImpl` / `log` / `sleep`，单测据此换掉网络与时钟。
 * 返回 { live: Map<name, { via, waitedMs }>, missing: [{ pkg, waitedMs }] }。
 */
export async function checkRegistry(pkgs, ctx = {}) {
  const options = ctx.options ?? readRegistryOptions()
  // 默认值集中在这里定：下层函数都靠 ctx 里的这几个字段，漏一个就会静默把请求打成「查不到」。
  const run = {
    fetchImpl: fetch,
    log: console.log,
    sleep: defaultSleep,
    ...ctx,
    options,
    startedAt: Date.now(),
  }
  const log = run.log ?? console.log

  log(
    `核对 npm 上的版本（共 ${pkgs.length} 个包；精确端点预算 ${formatSpan(options.budgetMs)}，` +
      `之后还有 ${formatSpan(options.finalCheckMs)} 复核窗口）：`,
  )

  const first = await waitForVersions(pkgs, run)
  const second = first.pending.length > 0
    ? await confirmPending(first.pending, run)
    : { confirmed: new Map(), missing: [] }

  const live = new Map()
  for (const [name, waitedMs] of first.live) live.set(name, { via: 'exact', waitedMs })
  for (const [name, info] of second.confirmed) live.set(name, info)

  return {
    live,
    missing: second.missing.map((pkg) => ({ pkg, waitedMs: Date.now() - run.startedAt })),
    options,
  }
}

/* ═══════════════════════ 版本 / tag / 元数据校验 ═══════════════════════ */

function readJson(path, problems) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    problems.push(`无法解析 ${path}：${error.message}`)
    return undefined
  }
}

/** 收集 workspace 包：packages/* 与 apps/*（与 pnpm-workspace.yaml 对齐）。 */
export function collectPackages(repoRoot, problems) {
  const packages = []
  for (const group of ['packages', 'apps']) {
    const groupDir = join(repoRoot, group)
    if (!existsSync(groupDir)) continue
    for (const name of readdirSync(groupDir, { withFileTypes: true })) {
      if (!name.isDirectory()) continue
      const manifestPath = join(groupDir, name.name, 'package.json')
      if (!existsSync(manifestPath)) continue
      const manifest = readJson(manifestPath, problems)
      if (!manifest?.name) {
        problems.push(`${group}/${name.name}/package.json 缺少 name`)
        continue
      }
      packages.push({
        dir: `${group}/${name.name}`,
        name: manifest.name,
        version: manifest.version,
        private: manifest.private === true,
        license: manifest.license,
        files: manifest.files,
        access: manifest.publishConfig?.access,
        repositoryUrl: manifest.repository?.url,
      })
    }
  }
  return packages
}

function resolveTagVersion(argv, problems) {
  const flagIndex = argv.indexOf('--tag')
  const tag = flagIndex >= 0 ? argv[flagIndex + 1] : process.env.RELEASE_TAG
  if (!tag) return undefined
  const match = /^v(.+)$/.exec(tag.trim())
  if (!match) {
    problems.push(`tag 格式应为 v<version>（例如 v0.3.0），实际收到：${tag}`)
    return undefined
  }
  return match[1]
}

/* ═══════════════════════ 主流程 ═══════════════════════ */

export async function main(argv = process.argv) {
  const problems = []
  const repoRoot = resolve(dirname(SCRIPT_PATH), '../..')
  const packages = collectPackages(repoRoot, problems)
  const publishable = packages.filter((p) => !p.private)
  const privatePkgs = packages.filter((p) => p.private)

  if (publishable.length === 0) problems.push('没有找到任何可发布包，检查 collectPackages 的目录约定')

  // ---- 1. 版本一致性 ----
  const versions = new Set(publishable.map((p) => p.version))
  const consistent = versions.size === 1
  if (!consistent) {
    const detail = publishable.map((p) => `  ${p.name}@${p.version}`).join('\n')
    problems.push(
      `可发布包版本不一致（本仓要求固定版本）：\n${detail}\n` +
        '修复：把所有可发布包的 version 改成同一个值，并在同一次发布中全部推上去。',
    )
  }
  const version = consistent ? publishable[0]?.version : undefined

  // ---- 2. tag 与版本一致（版本分叉时已报错，不再叠加一条误导性的 tag 对比）----
  const tagVersion = resolveTagVersion(argv, problems)
  if (tagVersion && version && tagVersion !== version) {
    problems.push(`tag 版本 ${tagVersion} 与包版本 ${version} 不一致。请先把版本号改成 ${tagVersion} 再打 tag。`)
  }

  // ---- 3. 元数据 ----
  for (const pkg of publishable) {
    if (!pkg.version) problems.push(`${pkg.name} 缺少 version`)
    if (pkg.license !== 'MIT') problems.push(`${pkg.name} 的 license 应为 MIT，实际：${pkg.license ?? '(缺失)'}`)
    if (!pkg.files?.length) problems.push(`${pkg.name} 缺少 files 白名单（会把源码与测试一起发布）`)
    if (pkg.access !== 'public')
      problems.push(`${pkg.name} 的 publishConfig.access 应为 public，实际：${pkg.access ?? '(缺失)'}`)
    if (pkg.repositoryUrl && !pkg.repositoryUrl.includes(EXPECTED_REPO)) {
      problems.push(`${pkg.name} 的 repository.url 指向 ${pkg.repositoryUrl}，期望包含 ${EXPECTED_REPO}`)
    }
  }

  // ---- 输出 ----
  console.log(`仓库：${repoRoot}`)
  console.log(`可发布包 ${publishable.length} 个${consistent ? `，版本 ${version}` : '（版本不一致，详见下方报错）'}：`)
  for (const pkg of publishable) console.log(`  - ${pkg.name}@${pkg.version}`)
  if (privatePkgs.length) {
    console.log(`私有包 ${privatePkgs.length} 个（不发布）：${privatePkgs.map((p) => p.name).join(', ')}`)
  }
  if (tagVersion) console.log(`tag 校验：v${tagVersion}${version ? ` ↔ ${version}` : '（包版本不一致，跳过对比）'}`)

  // ---- 4. 发布后核对：npm 上真的有这个版本（发布 workflow 在 publish 之后跑）----
  if (argv.includes('--check-registry') && version) {
    const result = await checkRegistry(publishable)
    const slowest = []

    for (const pkg of publishable) {
      const info = result.live.get(pkg.name)
      if (info) {
        const note = info.via === 'packument' ? '，精确端点仍 404，packument 已确认可见' : ''
        console.log(`  ✓ ${pkg.name}@${pkg.version}（等待 ${formatSpan(info.waitedMs)}${note}）`)
        slowest.push([pkg.name, info.waitedMs])
        continue
      }
      const missing = result.missing.find((m) => m.pkg.name === pkg.name)
      const waited = formatSpan(missing?.waitedMs ?? 0)
      console.log(
        `  ✗ ${pkg.name}@${pkg.version}：等了 ${waited}（精确端点 ${formatSpan(result.options.budgetMs)} + ` +
          `复核 ${formatSpan(result.options.finalCheckMs)}），两条查询路径都看不到它`,
      )
      console.log(`      先手工核对：npm view ${pkg.name}@${pkg.version} version`)
      console.log('      · 能打印出版本号 → 只是传播慢；重跑本 job 即可（发布与打 tag 都幂等，不会重复发）')
      console.log('      · 报 404 → 这次发布确实没上去；看 Publish 步骤的日志，修好后重新发布')
      problems.push(
        `${pkg.name}@${pkg.version} 发布后 ${waited} 内未在 npm 上查到（精确端点与 packument 均不可见）`,
      )
    }

    const confirmedByPackument = [...result.live].filter(([, info]) => info.via === 'packument')
    if (confirmedByPackument.length) {
      console.log(
        `  · 提示：${confirmedByPackument.map(([name]) => name).join(', ')} 的精确端点有复制延迟` +
          '（不影响安装与解析），稍后自会就绪',
      )
    }
    // 把「最慢的那个等了多久」打出来：下次该不该调预算，看这个数而不是猜。
    slowest.sort((a, b) => b[1] - a[1])
    if (slowest.length && slowest[0][1] >= result.options.firstIntervalMs) {
      const [slowestName, slowestMs] = slowest[0]
      console.log(
        `  · 本次最慢：${slowestName} ${formatSpan(slowestMs)}` +
          `（预算 ${formatSpan(result.options.budgetMs)}，可用 VERIFY_REGISTRY_TIMEOUT_MS 调整）`,
      )
    }
  }

  if (problems.length > 0) {
    // 失败详情统一走 stdout：和上方摘要保持固定顺序（stderr 会先于 stdout 刷新，导致日志顺序颠倒）。
    console.log(`\n发布校验失败（${problems.length} 项）：`)
    for (const message of problems) console.log(`  ✗ ${message}`)
    return 1
  }

  console.log('\n发布前置校验通过 ✔')
  return 0
}

// 被 import（单测）时不执行主流程：只有直接 `node scripts/ci/verify-release.mjs` 才跑。
if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  process.exitCode = await main()
}
