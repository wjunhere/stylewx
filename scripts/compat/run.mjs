#!/usr/bin/env node
/**
 * StyleWX 兼容性矩阵集成入口。
 *
 * 真实调用三层脚本（不复制、不伪造、不 mock）：
 *   L1 scripts/compat/cases/generate.mjs  生成 41 例样刊与静态检查
 *   L2 scripts/compat/browser/check.mjs   真实 Playwright 五视口浏览器检查（裸片段 + UTF-8 标准宿主）
 *   L3 scripts/compat/wechat/verify.mjs   无读回时全量 untested 的微信只读基线
 * 集成层只做宿主封装、编码因果对照、核对与总矩阵/zip 打包，不改三层脚本。
 * L1/L2 的样刊 fail 属于样刊问题，不阻止继续运行；只有程序故障才非零退出。
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '../..')
const DEFAULT_THEME = 'tech-minimal'
const EXPECTED_CASE_COUNT = 41
const EXPECTED_VIEWPORT_COUNT = 5

const LAYERS = {
  l1: {
    name: 'L1 静态层',
    script: 'scripts/compat/cases/generate.mjs',
  },
  l2: {
    name: 'L2 浏览器层',
    script: 'scripts/compat/browser/check.mjs',
  },
  l3: {
    name: 'L3 微信只读核对',
    script: 'scripts/compat/wechat/verify.mjs',
  },
}

const STATUS_LABEL = { pass: '通过', warn: '注意', fail: '失败', untested: '未测' }
const CATEGORY_DEFS = [
  {
    id: 'placeholder-asset',
    label: '占位/外链素材问题',
    description:
      '样刊示例里的 example.com 外链图片/背景图未加载（不能称图片正常），或 Mermaid / 搜索 / 音乐 / 视频平台组件仍是静态占位；本流程不访问外网，这类问题不等同于布局缺陷。',
  },
  {
    id: 'layout',
    label: '布局问题',
    description: '真实 Chromium / WebKit 五视口采集到的非预期横向溢出、文本裁切、图片变形等布局判定。',
  },
  {
    id: 'sample-markup',
    label: '样刊校验错误',
    description: 'L1 静态校验或渲染检查的样刊错误，例如 Markdown 任务列表生成了微信不支持的 <input> 标签。',
  },
  {
    id: 'capture-limitation',
    label: '采集限制',
    description:
      '超长页整页截图超过浏览器单图 32767px 上限：保留 L2 的 screenshot_truncated 标记与视口原图，或由集成层用真实引擎分段补充（不改写 L2 原始判定）。',
  },
  {
    id: 'encoding',
    label: '编码差异',
    description: '原始 HTML 非 ASCII 且浏览器未按 UTF-8 解码；主矩阵使用 UTF-8 标准宿主，裸片段原始编码结果单独保留对照。',
  },
  {
    id: 'other',
    label: '其他问题',
    description: '未归入以上类别的资源失败、运行错误或其他诊断。',
  },
]

function usage() {
  return [
    '用法: node scripts/compat/run.mjs --out DIR [--theme 主题名] [--zip FILE | --no-zip] [--fail-on-sample]',
    '',
    '  --out DIR           输出目录（必填；只清理本脚本自己的 L1/L2/L3/logs/supplemental/报告文件）',
    `  --theme NAME        L1 样刊主题（默认 ${DEFAULT_THEME}）`,
    '  --zip FILE          zip 输出路径（默认 <out>.zip；不得位于输出目录内部）',
    '  --no-zip            不生成 zip',
    '  --fail-on-sample    若样刊存在 fail 则退出码 1（默认仅程序故障退出 1，完整报告照常产出）',
    '  --help              显示本帮助',
    '',
    '依赖：#34 微信只读核对、#35 L1 样刊生成器、#36 浏览器兼容层。',
  ].join('\n')
}

function parseArgs(argv) {
  const args = {
    out: '',
    theme: DEFAULT_THEME,
    zip: '',
    noZip: false,
    failOnSample: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const take = (flag) => {
      const value = argv[i + 1]
      if (!value || value.startsWith('--')) throw new Error(`${flag} 缺少参数值`)
      i += 1
      return value
    }
    if (arg === '--help' || arg === '-h') args.help = true
    else if (arg === '--out') args.out = take('--out')
    else if (arg.startsWith('--out=')) args.out = arg.slice('--out='.length)
    else if (arg === '--theme') args.theme = take('--theme')
    else if (arg.startsWith('--theme=')) args.theme = arg.slice('--theme='.length)
    else if (arg === '--zip') args.zip = take('--zip')
    else if (arg.startsWith('--zip=')) args.zip = arg.slice('--zip='.length)
    else if (arg === '--no-zip') args.noZip = true
    else if (arg === '--fail-on-sample') args.failOnSample = true
    else throw new Error(`未知参数：${arg}`)
  }
  if (args.help) return args
  if (!args.out) throw new Error('缺少必填参数 --out DIR')
  if (!args.theme) throw new Error('--theme 不能为空')
  return args
}

function toPosix(value) {
  return value.split(sep).join('/')
}

function safeCaseDir(index, id) {
  const clean = String(id).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 48) || 'case'
  return `${String(index + 1).padStart(2, '0')}-${clean}`
}

function fail(phase, message) {
  const error = new Error(message)
  error.phase = phase
  throw error
}

function assert(condition, phase, message) {
  if (!condition) fail(phase, message)
}

function readJson(filePath, label) {
  assert(existsSync(filePath), label, `找不到文件：${label}`)
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch (error) {
    fail(label, `${label} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`)
  }
}

function writeJson(filePath, value) {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function prepareOutputDir(outArg) {
  const outDir = resolve(outArg)
  const fsRoot = parse(outDir).root
  if (outDir === REPO_ROOT || outDir === fsRoot) {
    throw new Error(`拒绝写入危险输出目录：${outDir}`)
  }
  if (existsSync(join(outDir, '.git'))) {
    throw new Error(`拒绝写入 git 仓库目录：${outDir}`)
  }
  if (existsSync(outDir) && !statSync(outDir).isDirectory()) {
    throw new Error(`输出路径不是目录：${outDir}`)
  }
  mkdirSync(outDir, { recursive: true })
  for (const entry of [
    'L1',
    'hosted-sample',
    'L2-raw',
    'L2-hosted',
    'causal',
    'L3',
    'logs',
    'supplemental',
    'index.html',
    'matrix.html',
    'summary.json',
  ]) {
    rmSync(join(outDir, entry), { recursive: true, force: true })
  }
  for (const dir of ['L1', 'L3', 'logs', 'supplemental']) {
    mkdirSync(join(outDir, dir), { recursive: true })
  }
  return outDir
}

function layerCommand(relativeScript, args) {
  return `node ${relativeScript} ${args.join(' ')}`
}

function runLayer(name, layerScript, args, logPath) {
  const startedAt = new Date().toISOString()
  const startedMs = Date.now()
  const result = spawnSync(process.execPath, [layerScript, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
  })
  const finishedAt = new Date().toISOString()
  const log = [
    `layer=${name}`,
    `command=node ${layerScript} ${args.join(' ')}`,
    `startedAt=${startedAt}`,
    `finishedAt=${finishedAt}`,
    `exitCode=${result.status}`,
    `signal=${result.signal ?? 'none'}`,
    `spawnError=${result.error ? result.error.message : 'none'}`,
    '--- stdout ---',
    result.stdout ?? '',
    '--- stderr ---',
    result.stderr ?? '',
    '',
  ].join('\n')
  writeFileSync(logPath, log, 'utf8')

  const record = {
    name,
    script: layerScript,
    args,
    exitCode: result.status,
    signal: result.signal,
    spawnError: result.error ? result.error.message : null,
    durationMs: Date.now() - startedMs,
    log: toPosix(relative(dirname(dirname(logPath)), logPath)),
  }
  if (result.error) fail(name, `无法启动 ${layerScript}：${result.error.message}`)
  if (result.signal) fail(name, `${layerScript} 被信号终止：${result.signal}`)
  if (result.status !== 0) {
    const tail = `${result.stderr || result.stdout || ''}`.trim().split(/\r?\n/).slice(-8).join(' | ')
    fail(name, `${layerScript} 退出码 ${result.status}（程序失败）：${tail}`)
  }
  return record
}

function pngSize(filePath) {
  if (!existsSync(filePath)) return null
  const fd = openSync(filePath, 'r')
  try {
    const buf = Buffer.alloc(24)
    const read = readSync(fd, buf, 0, 24, 0)
    if (read < 24 || buf.slice(1, 4).toString('ascii') !== 'PNG') return null
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  } finally {
    closeSync(fd)
  }
}

function listFilesRecursive(dir) {
  if (!existsSync(dir)) return []
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...listFilesRecursive(full))
    else if (entry.isFile()) files.push(full)
  }
  return files
}

function validateL1(outDir, theme) {
  const layerDir = join(outDir, 'L1')
  const manifest = readJson(join(layerDir, 'manifest.json'), 'l1')
  const report = readJson(join(layerDir, 'l1-report.json'), 'l1')
  assert(manifest.version === 1, 'l1', `L1 manifest.version 必须为 1，实际 ${JSON.stringify(manifest.version)}`)
  assert(Array.isArray(manifest.cases), 'l1', 'L1 manifest.cases 必须是数组')
  assert(
    manifest.cases.length === EXPECTED_CASE_COUNT,
    'l1',
    `L1 样刊数量应为 ${EXPECTED_CASE_COUNT}，实际 ${manifest.cases.length}`,
  )
  assert(report.schemaVersion === 1, 'l1', `L1 报告 schemaVersion 必须为 1`)
  assert(report.theme === theme, 'l1', `L1 报告主题应为 ${theme}，实际 ${report.theme}`)
  assert(Object.keys(report.results ?? {}).length === manifest.cases.length, 'l1', 'L1 报告 results 数量与 manifest 不一致')

  const seen = new Set()
  const summary = { pass: 0, warn: 0, fail: 0, untested: 0 }
  for (const [index, item] of manifest.cases.entries()) {
    assert(item && typeof item.id === 'string' && item.id, 'l1', `L1 manifest.cases[${index}].id 非法`)
    assert(!seen.has(item.id), 'l1', `L1 manifest 存在重复 id：${item.id}`)
    seen.add(item.id)
    for (const field of ['component', 'title', 'html', 'staticStatus']) {
      assert(typeof item[field] === 'string' && item[field], 'l1', `L1 用例 ${item.id}.${field} 非法`)
    }
    assert(Object.hasOwn(STATUS_LABEL, item.staticStatus), 'l1', `L1 用例 ${item.id} staticStatus 非法：${item.staticStatus}`)
    assert(
      !isAbsolute(item.html) && !item.html.startsWith('/') && !item.html.includes('..'),
      'l1',
      `L1 用例 ${item.id} html 必须是样刊内相对路径：${item.html}`,
    )
    const htmlPath = resolve(layerDir, item.html)
    assert(existsSync(htmlPath), 'l1', `L1 用例 ${item.id} 缺少 HTML：${item.html}`)
    const inputPath = join(layerDir, 'cases', item.id, 'input.md')
    const reportPath = join(layerDir, 'cases', item.id, 'report.json')
    assert(existsSync(inputPath), 'l1', `L1 用例 ${item.id} 缺少 input.md`)
    assert(existsSync(reportPath), 'l1', `L1 用例 ${item.id} 缺少 report.json`)
    const detail = readJson(reportPath, 'l1')
    assert(detail.id === item.id, 'l1', `L1 用例 ${item.id} report.id 不一致`)
    assert(detail.staticStatus === item.staticStatus, 'l1', `L1 用例 ${item.id} 状态不一致`)
    const result = report.results?.[item.id]
    assert(result, 'l1', `L1 报告缺少用例 ${item.id}`)
    assert(result.staticStatus === item.staticStatus, 'l1', `L1 汇总状态与 manifest 不一致：${item.id}`)
    summary[item.staticStatus] += 1
  }
  for (const status of Object.keys(summary)) {
    assert(report.summary?.[status] === summary[status], 'l1', `L1 summary.${status} 与用例统计不一致`)
  }
  assert(report.summary?.total === manifest.cases.length, 'l1', 'L1 summary.total 与用例数不一致')
  return { layerDir, manifest, report, summary }
}

function validateL2(outDir, subdir, manifest, options = {}) {
  const layerDir = join(outDir, subdir)
  const browser = readJson(join(layerDir, 'browser.json'), 'l2')
  assert(browser.schemaVersion === 1, 'l2', 'L2 browser.json schemaVersion 必须为 1')
  assert(browser.layer === 'browser', 'l2', 'L2 browser.json layer 必须为 browser')
  assert(Array.isArray(browser.profiles), 'l2', 'L2 profiles 必须是数组')
  assert(
    browser.profiles.length === EXPECTED_VIEWPORT_COUNT,
    'l2',
    `L2 视口数量应为 ${EXPECTED_VIEWPORT_COUNT}，实际 ${browser.profiles.length}`,
  )
  const profileIds = browser.profiles.map((profile) => profile.id)
  assert(new Set(profileIds).size === profileIds.length, 'l2', 'L2 视口 id 重复')
  assert(Array.isArray(browser.cases), 'l2', 'L2 cases 必须是数组')
  assert(browser.cases.length === manifest.cases.length, 'l2', 'L2 用例数与 manifest 不一致')

  const referencedShots = new Set()
  for (const [index, expected] of manifest.cases.entries()) {
    const caseResult = browser.cases[index]
    assert(caseResult?.id === expected.id, 'l2', `L2 用例顺序或 id 不一致：期望 ${expected.id}，实际 ${caseResult?.id}`)
    assert(caseResult.staticStatus === expected.staticStatus, 'l2', `L2 用例 ${expected.id} staticStatus 与 manifest 不一致`)
    assert(caseResult.realDeviceStatus === 'untested', 'l2', `L2 用例 ${expected.id} 真机状态应为 untested`)
    for (const profileId of profileIds) {
      const profile = caseResult.profiles?.[profileId]
      assert(profile, 'l2', `L2 用例 ${expected.id} 缺少视口 ${profileId}`)
      assert(Object.hasOwn(STATUS_LABEL, profile.status), 'l2', `L2 用例 ${expected.id}/${profileId} 状态非法`)
      if (profile.screenshot) {
        const rel = profile.screenshot.relativePath
        assert(typeof rel === 'string' && rel.startsWith('shots/'), 'l2', `L2 截图路径非法：${expected.id}/${profileId}`)
        assert(!rel.includes('..'), 'l2', `L2 截图路径越界：${rel}`)
        const abs = resolve(layerDir, rel)
        assert(existsSync(abs), 'l2', `L2 截图缺失：${rel}`)
        const size = pngSize(abs)
        assert(size, 'l2', `L2 截图不是合法 PNG：${rel}`)
        if (profile.screenshot.width != null) {
          assert(size.width === profile.screenshot.width, 'l2', `L2 截图宽度记录不一致：${rel}`)
        }
        if (profile.screenshot.height != null) {
          assert(size.height === profile.screenshot.height, 'l2', `L2 截图高度记录不一致：${rel}`)
        }
        if (profile.screenshot.captureMode === 'viewport-fallback-max-dimension') {
          assert(
            (profile.issues ?? []).some((issue) => issue.code === 'screenshot_truncated'),
            'l2',
            `L2 长图截断标记缺失：${expected.id}/${profileId}`,
          )
        }
        referencedShots.add(toPosix(rel))
      }
      if (options.requireHosted) {
        const doc = profile.metrics?.document
        assert(doc, 'l2-hosted', `宿主矩阵缺少视口指标：${expected.id}/${profileId}`)
        assert(String(doc.characterSet).toLowerCase() === 'utf-8', 'l2-hosted', `宿主矩阵 charset 非 UTF-8：${expected.id}/${profileId} = ${doc.characterSet}`)
        assert(doc.compatMode === 'CSS1Compat', 'l2-hosted', `宿主矩阵非标准文档模式：${expected.id}/${profileId} = ${doc.compatMode}`)
        assert(doc.doctype === true, 'l2-hosted', `宿主矩阵缺少 doctype：${expected.id}/${profileId}`)
        assert(
          !(profile.issues ?? []).some((issue) => issue.code === 'charset_mojibake'),
          'l2-hosted',
          `宿主矩阵仍报告 charset_mojibake：${expected.id}/${profileId}`,
        )
      }
    }
    const profileKeys = Object.keys(caseResult.profiles).sort()
    assert(
      JSON.stringify(profileKeys) === JSON.stringify([...profileIds].sort()),
      'l2',
      `L2 用例 ${expected.id} 视口集合与 profiles 不一致`,
    )
  }

  const actualShotFiles = listFilesRecursive(join(layerDir, 'shots'))
    .filter((file) => file.toLowerCase().endsWith('.png'))
    .map((file) => toPosix(relative(layerDir, file)))
  const actualShotSet = new Set(actualShotFiles)
  assert(actualShotSet.size === actualShotFiles.length, 'l2', 'L2 shots 目录存在重复路径')
  for (const rel of actualShotSet) {
    assert(referencedShots.has(rel), 'l2', `L2 shots 目录存在未被 browser.json 引用的截图：${rel}`)
  }
  assert(
    browser.summary?.screenshotCount === referencedShots.size,
    'l2',
    `L2 summary.screenshotCount=${browser.summary?.screenshotCount}，实际引用 ${referencedShots.size}`,
  )
  assert(
    browser.realDevice?.status === 'untested' && Array.isArray(browser.realDevice?.platforms) && browser.realDevice.platforms.length > 0,
    'l2',
    'L2 realDevice 必须全部标记 untested',
  )
  for (const platform of browser.realDevice.platforms) {
    assert(platform.status === 'untested', 'l2', `L2 真机平台 ${platform.id} 状态应为 untested`)
  }
  return { layerDir, browser, profileIds, referencedShots }
}

function validateL3(outDir, manifest) {
  const layerDir = join(outDir, 'L3')
  const wechat = readJson(join(layerDir, 'wechat.json'), 'l3')
  assert(wechat.version === 1, 'l3', 'L3 输出 version 必须为 1')
  assert(wechat.layer === 'wechat', 'l3', 'L3 输出 layer 必须为 wechat')
  assert(Array.isArray(wechat.cases), 'l3', 'L3 cases 必须是数组')
  assert(wechat.cases.length === manifest.cases.length, 'l3', 'L3 用例数与 manifest 不一致')
  assert(wechat.readbackInputs?.mode === 'none', 'l3', 'L3 必须为无读回输入模式')
  assert(wechat.summary?.total === manifest.cases.length, 'l3', 'L3 summary.total 与用例数不一致')
  assert(wechat.summary?.untested === manifest.cases.length, 'l3', 'L3 无读回时必须全部 untested')
  assert(wechat.summary?.pass === 0 && wechat.summary?.warn === 0 && wechat.summary?.fail === 0, 'l3', 'L3 无读回时不应出现 pass/warn/fail')
  for (const [index, expected] of manifest.cases.entries()) {
    const item = wechat.cases[index]
    assert(item?.id === expected.id, 'l3', `L3 用例顺序或 id 不一致：期望 ${expected.id}，实际 ${item?.id}`)
    assert(item.status === 'untested', 'l3', `L3 用例 ${expected.id} 应为 untested，实际 ${item.status}`)
    assert(item.readback?.present === false, 'l3', `L3 用例 ${expected.id} 不应包含真实读回`)
    assert(item.readback?.reason === 'no-real-readback', 'l3', `L3 用例 ${expected.id} 读回原因应为 no-real-readback`)
  }
  return { layerDir, wechat }
}

function sha256Text(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function stripHtmlTags(html) {
  let out = ''
  let index = 0
  while (index < html.length) {
    const lt = html.indexOf('<', index)
    if (lt < 0) {
      out += html.slice(index)
      break
    }
    out += html.slice(index, lt)
    let cursor = lt + 1
    let quote = null
    while (cursor < html.length) {
      const ch = html[cursor]
      if (quote) {
        if (ch === quote) quote = null
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        break
      }
      cursor += 1
    }
    index = cursor + 1
  }
  return out
}

function sourceHasVisibleHan(html) {
  return /[\u3400-\u9fff]/.test(stripHtmlTags(html))
}

function fileSha256(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function standardHostHtml({ fragment, title, id }) {
  const prefix = `<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escapeHtml(title)} · ${escapeHtml(id)}</title>\n</head>\n<body>\n<!-- stylewx-host:fragment:start -->\n`
  const suffix = `\n<!-- stylewx-host:fragment:end -->\n</body>\n</html>\n`
  return { prefix, suffix, html: `${prefix}${fragment}${suffix}` }
}

function buildHostedSample(outDir, l1) {
  const hostedDir = join(outDir, 'hosted-sample')
  rmSync(hostedDir, { recursive: true, force: true })
  cpSync(l1.layerDir, hostedDir, { recursive: true })
  const entries = []
  const hostedCases = []
  for (const item of l1.manifest.cases) {
    const sourceHtml = join(l1.layerDir, item.html)
    const fragment = readFileSync(sourceHtml, 'utf8')
    const wrapper = standardHostHtml({ fragment, title: item.title, id: item.id })
    const hostedRel = `cases/${item.id}/host.html`
    const hostedAbs = join(hostedDir, hostedRel)
    writeFileSync(hostedAbs, wrapper.html, 'utf8')
    const readBack = readFileSync(hostedAbs, 'utf8')
    const embedded = readBack.slice(wrapper.prefix.length, readBack.length - wrapper.suffix.length)
    assert(embedded === fragment, 'host', `宿主嵌入片段不完整：${item.id}`)
    const originalSha256 = sha256Text(fragment)
    const embeddedSha256 = sha256Text(embedded)
    assert(originalSha256 === embeddedSha256, 'host', `原文哈希不一致：${item.id}`)
    entries.push({
      id: item.id,
      sourceHtml: item.html,
      hostedHtml: hostedRel,
      relativeBaseDir: toPosix(dirname(item.html)),
      hostedBaseDir: toPosix(dirname(hostedRel)),
      relativeBasePreserved: toPosix(dirname(item.html)) === toPosix(dirname(hostedRel)),
      originalSha256,
      embeddedFragmentSha256: embeddedSha256,
      hostedSha256: sha256Text(wrapper.html),
      sourceBytes: Buffer.byteLength(fragment, 'utf8'),
    })
    hostedCases.push({ ...item, html: hostedRel })
  }
  const manifest = { version: 1, cases: hostedCases }
  writeJson(join(hostedDir, 'manifest.json'), manifest)
  const meta = {
    schemaVersion: 1,
    layer: 'integration-host',
    source: 'L1',
    htmlDoctype: '<!doctype html>',
    charset: 'utf-8',
    viewport: 'width=device-width, initial-scale=1',
    addedRepairCss: false,
    fragmentExactness: 'byte-for-byte embedded between markers; SHA-256 verified',
    entries,
  }
  writeJson(join(hostedDir, 'host-meta.json'), meta)
  return { dir: hostedDir, manifest, meta }
}

function buildCausalSample(outDir, l1) {
  const sourceId = 'component-image-card'
  const item = l1.manifest.cases.find((entry) => entry.id === sourceId)
  assert(item, 'causal', `找不到因果对照用例：${sourceId}`)
  const sampleDir = join(outDir, 'causal', 'sample')
  rmSync(join(outDir, 'causal'), { recursive: true, force: true })
  const caseDir = join(sampleDir, 'cases', sourceId)
  mkdirSync(dirname(caseDir), { recursive: true })
  cpSync(dirname(join(l1.layerDir, item.html)), caseDir, { recursive: true })
  const fragment = readFileSync(join(l1.layerDir, item.html), 'utf8')
  const charsetPrefix = `<meta charset="utf-8">\n`
  const charsetOnlyHtml = `${charsetPrefix}${fragment}`
  const charsetOnlyAbs = join(caseDir, 'charset-only.html')
  writeFileSync(charsetOnlyAbs, charsetOnlyHtml, 'utf8')
  const standard = standardHostHtml({ fragment, title: item.title, id: 'control-standard-host' })
  const standardAbs = join(caseDir, 'standard-host.html')
  writeFileSync(standardAbs, standard.html, 'utf8')
  const readCharset = readFileSync(charsetOnlyAbs, 'utf8')
  const readStandard = readFileSync(standardAbs, 'utf8')
  assert(readCharset.slice(charsetPrefix.length) === fragment, 'causal', '仅改编码对照嵌入了不一致的片段')
  assert(readStandard.slice(standard.prefix.length, readStandard.length - standard.suffix.length) === fragment, 'causal', '标准宿主对照嵌入了不一致的片段')
  const manifest = {
    version: 1,
    cases: [
      {
        id: 'control-charset-only',
        component: item.component,
        title: `${item.title}（仅加 charset，不改文档模式）`,
        html: `cases/${sourceId}/charset-only.html`,
        staticStatus: item.staticStatus,
      },
      {
        id: 'control-standard-host',
        component: item.component,
        title: `${item.title}（UTF-8 标准宿主）`,
        html: `cases/${sourceId}/standard-host.html`,
        staticStatus: item.staticStatus,
      },
    ],
  }
  writeJson(join(sampleDir, 'manifest.json'), manifest)
  const meta = {
    schemaVersion: 1,
    layer: 'integration-causal-control',
    sourceCaseId: sourceId,
    sourceHtml: item.html,
    originalSha256: sha256Text(fragment),
    variants: {
      rawBare: { html: item.html, htmlMode: 'original fragment (no doctype / no charset)', hash: sha256Text(fragment) },
      charsetOnly: {
        html: `cases/${sourceId}/charset-only.html`,
        change: 'only add <meta charset="utf-8">',
        doctype: false,
        viewportMeta: false,
        fragmentSha256: sha256Text(readCharset.slice(charsetPrefix.length)),
      },
      standardHost: {
        html: `cases/${sourceId}/standard-host.html`,
        change: 'add doctype + meta charset + viewport + standard html/head/body, no repair CSS',
        doctype: true,
        viewportMeta: true,
        fragmentSha256: sha256Text(readStandard.slice(standard.prefix.length, readStandard.length - standard.suffix.length)),
      },
    },
  }
  writeJson(join(outDir, 'causal', 'sample', 'causal-meta.json'), meta)
  return { sampleDir, manifest, meta }
}

function collectIssueCases(browser, code) {
  const cases = []
  for (const item of browser.cases) {
    const profiles = Object.entries(item.profiles)
      .filter(([, profile]) => (profile.issues ?? []).some((issue) => issue.code === code))
      .map(([profileId]) => profileId)
    if (profiles.length > 0) cases.push({ id: item.id, profiles })
  }
  return cases
}

async function verifyHostedAndCausalChinese(outDir, hosted, causal, l1) {
  let playwright
  try {
    playwright = await import('playwright')
  } catch (error) {
    fail('host-verify', `核验宿主中文需要 Playwright：${error instanceof Error ? error.message : String(error)}`)
  }
  const { webkit } = playwright
  const browser = await webkit.launch({ headless: true })
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  const inspect = async (filePath, expectedHasHan) => {
    await page.goto(pathToFileURL(filePath).href, { waitUntil: 'domcontentloaded', timeout: 30000 })
    const info = await page.evaluate(() => {
      const text = document.body ? document.body.innerText : ''
      return {
        characterSet: document.characterSet,
        compatMode: document.compatMode,
        doctype: Boolean(document.doctype),
        hasHan: /[\u3400-\u9fff]/.test(text),
        textSample: text.replace(/\s+/g, ' ').trim().slice(0, 120),
      }
    })
    return { ...info, expectedHasHan, ok: info.hasHan === expectedHasHan }
  }
  try {
    const hostedChecks = []
    for (const entry of hosted.meta.entries) {
      const sourceText = readFileSync(join(l1.layerDir, entry.sourceHtml), 'utf8')
      const expectedHasHan = sourceHasVisibleHan(sourceText)
      const result = await inspect(join(hosted.dir, entry.hostedHtml), expectedHasHan)
      const ok =
        String(result.characterSet).toLowerCase() === 'utf-8' &&
        result.compatMode === 'CSS1Compat' &&
        result.doctype === true &&
        result.hasHan === expectedHasHan
      hostedChecks.push({ id: entry.id, ...result, ok })
    }
    const hostedOk = hostedChecks.every((item) => item.ok)
    assert(hostedOk, 'host-verify', `宿主中文/编码核验失败：${hostedChecks.filter((item) => !item.ok).map((item) => item.id).join(', ')}`)

    const sourceItem = l1.manifest.cases.find((entry) => entry.id === causal.meta.sourceCaseId)
    const expectedHasHan = sourceHasVisibleHan(readFileSync(join(l1.layerDir, sourceItem.html), 'utf8'))
    const causalChecks = {
      rawBare: await inspect(join(l1.layerDir, sourceItem.html), expectedHasHan),
      charsetOnly: await inspect(join(causal.sampleDir, causal.meta.variants.charsetOnly.html), expectedHasHan),
      standardHost: await inspect(join(causal.sampleDir, causal.meta.variants.standardHost.html), expectedHasHan),
    }
    assert(
      String(causalChecks.charsetOnly.characterSet).toLowerCase() === 'utf-8' &&
        causalChecks.charsetOnly.compatMode === 'BackCompat' &&
        causalChecks.charsetOnly.doctype === false &&
        causalChecks.charsetOnly.hasHan === expectedHasHan,
      'host-verify',
      '仅加 charset 对照未保持 quirks 模式或中文仍不正确',
    )
    assert(
      String(causalChecks.standardHost.characterSet).toLowerCase() === 'utf-8' &&
        causalChecks.standardHost.compatMode === 'CSS1Compat' &&
        causalChecks.standardHost.doctype === true &&
        causalChecks.standardHost.hasHan === expectedHasHan,
      'host-verify',
      '标准宿主对照未进入标准模式或中文不正确',
    )
    assert(
      causalChecks.rawBare.hasHan === false && causalChecks.rawBare.compatMode === 'BackCompat',
      'host-verify',
      '裸片段对照未复现 WebKit 乱码/quirks 现象',
    )
    const verification = {
      schemaVersion: 1,
      layer: 'integration-host-verification',
      method: '真实 Playwright WebKit 390×844 打开页面并检查 document.characterSet / compatMode / doctype / 中文 Han 字符',
      hosted: {
        totalCases: hostedChecks.length,
        okCases: hostedChecks.filter((item) => item.ok).length,
        allCharacterSetUtf8: hostedChecks.every((item) => String(item.characterSet).toLowerCase() === 'utf-8'),
        allCompatModeCss1Compat: hostedChecks.every((item) => item.compatMode === 'CSS1Compat'),
        allDoctypePresent: hostedChecks.every((item) => item.doctype === true),
        allChineseTextOk: hostedChecks.every((item) => item.hasHan === item.expectedHasHan),
        failures: hostedChecks
          .filter((item) => !item.ok)
          .map((item) => ({ id: item.id, characterSet: item.characterSet, compatMode: item.compatMode, hasHan: item.hasHan })),
        browserMetricsProfileChecks: l1.manifest.cases.length * EXPECTED_VIEWPORT_COUNT,
        browserMetricsNote: '主矩阵 L2-hosted 全部 205 个用例×视口指标均核验 characterSet=UTF-8、compatMode=CSS1Compat、doctype=true',
      },
      causal: causalChecks,
    }
    writeJson(join(outDir, 'hosted-sample', 'host-verification.json'), verification)
    return verification
  } finally {
    await page.close().catch(() => {})
    await context.close().catch(() => {})
    await browser.close().catch(() => {})
  }
}

function summarizeCausalCase(outDir, browser, caseId, shotPrefix) {
  const browserCase = browser.cases.find((item) => item.id === caseId)
  assert(browserCase, 'causal', `因果对照缺少用例 ${caseId}`)
  const profiles = {}
  for (const profile of browser.profiles) {
    const result = browserCase.profiles[profile.id]
    const doc = result.metrics?.document ?? {}
    let screenshot = null
    if (result.screenshot) {
      const abs = result.screenshot.relativePath
      const fullPath = join(outDir, shotPrefix, abs)
      screenshot = {
        relativePath: `${shotPrefix}/${toPosix(abs)}`,
        width: result.screenshot.width,
        height: result.screenshot.height,
        fullPage: result.screenshot.fullPage,
        captureMode: result.screenshot.captureMode ?? null,
        bytes: existsSync(fullPath) ? statSync(fullPath).size : null,
        sha256: existsSync(fullPath) ? fileSha256(fullPath) : null,
      }
    }
    profiles[profile.id] = {
      status: result.status,
      characterSet: doc.characterSet ?? null,
      compatMode: doc.compatMode ?? null,
      doctype: doc.doctype ?? null,
      issueCodes: [...new Set((result.issues ?? []).map((issue) => issue.code))].sort(),
      screenshot,
    }
  }
  return { caseId, status: browserCase.status, profiles }
}

function buildCausalComparison(outDir, rawL2, causalL2, hostVerification, causalMeta) {
  const rawRow = summarizeCausalCase(outDir, rawL2.browser, causalMeta.meta.sourceCaseId, 'L2-raw')
  const charsetRow = summarizeCausalCase(outDir, causalL2.browser, 'control-charset-only', 'causal/L2')
  const standardRow = summarizeCausalCase(outDir, causalL2.browser, 'control-standard-host', 'causal/L2')
  const comparison = {
    schemaVersion: 1,
    layer: 'integration-causal-comparison',
    sourceCaseId: causalMeta.meta.sourceCaseId,
    conclusion:
      '同一裸片段只加 <meta charset="utf-8">（不加 doctype，仍是 BackCompat）即可让 WebKit 中文正常显示；再加标准文档模式/视口宿主后为 CSS1Compat。中文乱码是裸片段缺失编码声明导致，不是布局兼容失败。',
    variants: {
      rawBare: { description: 'L1 原始裸片段（无 doctype、无 charset、无 viewport）', textCheck: hostVerification.causal.rawBare, ...rawRow },
      charsetOnly: {
        description: '只加 <meta charset="utf-8">，不加 doctype/viewport（文档模式仍 BackCompat）',
        textCheck: hostVerification.causal.charsetOnly,
        ...charsetRow,
      },
      standardHost: {
        description: 'UTF-8 标准宿主：doctype + charset + viewport + 原样嵌入片段，无修复 CSS',
        textCheck: hostVerification.causal.standardHost,
        ...standardRow,
      },
    },
  }
  writeJson(join(outDir, 'causal', 'comparison.json'), comparison)
  return comparison
}

function findMissingShots(browser, profileIds) {
  const missing = []
  for (const item of browser.cases) {
    for (const profileId of profileIds) {
      const profile = item.profiles[profileId]
      if (profile.screenshot) continue
      const loadIssue = (profile.issues ?? []).find((issue) => issue.code === 'case_load_failed')
      missing.push({
        caseId: item.id,
        caseIndex: browser.cases.indexOf(item),
        title: item.title,
        component: item.component,
        profileId,
        profile: browser.profiles.find((p) => p.id === profileId),
        reason: loadIssue?.message ?? 'L2 未产出该视口截图',
      })
    }
  }
  return missing
}

async function waitForPageReady(page) {
  await page.evaluate(async () => {
    const images = Array.from(document.images)
    await Promise.all(
      images.map((img) => {
        if (img.complete) return true
        return new Promise((resolveDone) => {
          let done = false
          const finish = () => {
            if (done) return
            done = true
            resolveDone(true)
          }
          img.addEventListener('load', finish, { once: true })
          img.addEventListener('error', finish, { once: true })
          setTimeout(finish, 5000)
        })
      }),
    )
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((resolveDone) => setTimeout(resolveDone, 2000))])
    }
    await new Promise((resolveDone) => requestAnimationFrame(() => requestAnimationFrame(resolveDone)))
  })
}

async function captureSupplementalShots(outDir, sampleDir, missingShots) {
  const supplementRoot = join(outDir, 'supplemental')
  rmSync(supplementRoot, { recursive: true, force: true })
  mkdirSync(supplementRoot, { recursive: true })
  const entries = []
  if (missingShots.length === 0) {
    writeJson(join(supplementRoot, 'supplement.json'), {
      schemaVersion: 1,
      method: 'segmented-real-engine-composite',
      generatedAt: new Date().toISOString(),
      entries,
    })
    return entries
  }

  let playwright
  try {
    playwright = await import('playwright')
  } catch (error) {
    fail('l2-supplement', `补充截图需要 Playwright：${error instanceof Error ? error.message : String(error)}`)
  }
  const { chromium, webkit, firefox } = playwright
  const launchers = { chromium, webkit, firefox }
  const captureBrowsers = {}
  let combineBrowser = null
  try {
    for (const item of missingShots) {
      const engineName = item.profile?.engine
      const launcher = launchers[engineName]
      assert(launcher, 'l2-supplement', `未知浏览器引擎：${engineName}`)
      if (!captureBrowsers[engineName]) {
        captureBrowsers[engineName] = await launcher.launch({ headless: true })
      }
      const browser = captureBrowsers[engineName]
      const viewport = { width: item.profile.width, height: item.profile.height }
      const context = await browser.newContext({
        viewport,
        deviceScaleFactor: 1,
        hasTouch: true,
        isMobile: false,
      })
      const page = await context.newPage()
      const caseDir = safeCaseDir(item.caseIndex, item.caseId)
      const rawDir = join(supplementRoot, 'raw', caseDir, item.profileId)
      const finalRel = `supplemental/shots/${caseDir}/${item.profileId}.png`
      const finalAbs = join(outDir, finalRel)
      mkdirSync(rawDir, { recursive: true })
      mkdirSync(dirname(finalAbs), { recursive: true })
      const htmlAbs = resolve(sampleDir, 'cases', item.caseId, 'output.html')
      assert(existsSync(htmlAbs), 'l2-supplement', `样刊 HTML 不存在：${item.caseId}`)
      try {
        await page.goto(pathToFileURL(htmlAbs).href, { waitUntil: 'domcontentloaded', timeout: 30000 })
        await waitForPageReady(page)
        const dimensions = await page.evaluate(() => {
          const doc = document.documentElement
          return {
            scrollHeight: Math.max(doc.scrollHeight, document.body?.scrollHeight ?? 0),
            scrollWidth: Math.max(doc.scrollWidth, document.body?.scrollWidth ?? 0),
          }
        })
        const shotWidth = Math.max(viewport.width, Math.ceil(dimensions.scrollWidth))
        const shotHeight = Math.ceil(dimensions.scrollHeight)
        assert(shotHeight > 0 && shotHeight <= 400000, 'l2-supplement', `补充截图高度异常：${item.caseId}/${item.profileId} = ${shotHeight}`)
        const chunkHeight = 30000
        const parts = []
        for (let y = 0, index = 0; y < shotHeight; y += chunkHeight, index += 1) {
          const height = Math.min(chunkHeight, shotHeight - y)
          const partAbs = join(rawDir, `part-${String(index).padStart(2, '0')}.png`)
          await page.screenshot({
            path: partAbs,
            fullPage: true,
            clip: { x: 0, y, width: shotWidth, height },
            animations: 'disabled',
            timeout: 60000,
          })
          const size = pngSize(partAbs)
          assert(size && size.width === shotWidth && size.height === height, 'l2-supplement', `分段截图尺寸不符：${caseDir}/${item.profileId} part ${index}`)
          parts.push({
            relativePath: toPosix(relative(outDir, partAbs)),
            y,
            width: size.width,
            height: size.height,
          })
        }
        await context.close()

        if (!combineBrowser) combineBrowser = await chromium.launch({ headless: true })
        const combineHtmlAbs = join(rawDir, 'combine.html')
        const imgTags = parts
          .map(
            (part) =>
              `<img src="${escapeAttr(pathToFileURL(join(outDir, part.relativePath)).href)}" style="display:block;width:${part.width}px;height:${part.height}px">`,
          )
          .join('\n')
        writeFileSync(
          combineHtmlAbs,
          `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;width:${shotWidth}px;background:#fff}img{display:block}</style></head><body>${imgTags}</body></html>`,
          'utf8',
        )
        const combineContext = await combineBrowser.newContext({
          viewport: { width: shotWidth, height: Math.min(viewport.height, 1000) },
          deviceScaleFactor: 1,
        })
        const combinePage = await combineContext.newPage()
        try {
          await combinePage.goto(pathToFileURL(combineHtmlAbs).href, { waitUntil: 'load', timeout: 60000 })
          await combinePage.evaluate(async () => {
            await Promise.all(
              Array.from(document.images).map((img) => (typeof img.decode === 'function' ? img.decode().catch(() => {}) : null)),
            )
            await new Promise((resolveDone) => requestAnimationFrame(() => requestAnimationFrame(resolveDone)))
          })
          await combinePage.screenshot({ path: finalAbs, fullPage: true, animations: 'disabled', timeout: 120000 })
        } finally {
          await combineContext.close()
        }
        const finalSize = pngSize(finalAbs)
        assert(
          finalSize && finalSize.width === shotWidth && finalSize.height === shotHeight,
          'l2-supplement',
          `补充截图合成结果尺寸不符：${item.caseId}/${item.profileId}`,
        )
        entries.push({
          caseId: item.caseId,
          profileId: item.profileId,
          engine: item.profile.engine,
          width: finalSize.width,
          height: finalSize.height,
          png: finalRel,
          bytes: statSync(finalAbs).size,
          captureMethod: 'real-engine-segmented-capture + chromium-composite',
          reason: item.reason,
          rawParts: parts,
          combineHtml: toPosix(relative(outDir, combineHtmlAbs)),
        })
      } finally {
        await context.close().catch(() => {})
      }
    }
  } finally {
    for (const browser of Object.values(captureBrowsers)) {
      if (browser) await browser.close().catch(() => {})
    }
    if (combineBrowser) await combineBrowser.close().catch(() => {})
  }

  writeJson(join(supplementRoot, 'supplement.json'), {
    schemaVersion: 1,
    method: 'segmented-real-engine-composite',
    generatedAt: new Date().toISOString(),
    entries,
  })
  return entries
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeAttr(value) {
  return escapeHtml(value)
}

function decodeHtmlAttr(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function isPlaceholderUrl(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return false
  try {
    const host = new URL(value).hostname.toLowerCase()
    return host === 'example.com' || host.endsWith('.example.com') || host === 'example.org' || host === 'example.net'
  } catch {
    return false
  }
}

function classifyBrowserIssue(issue) {
  const code = issue.code ?? ''
  if (code === 'placeholder_external_unloaded' || code === 'mermaid_unrendered' || code === 'platform_widget_placeholder') {
    return 'placeholder-asset'
  }
  if (code === 'charset_mojibake') return 'encoding'
  if (code === 'screenshot_truncated' || code === 'screenshot_failed') return 'capture-limitation'
  if (code === 'case_load_failed') {
    return /Cannot take screenshot larger than|screenshot/i.test(issue.message ?? '')
      ? 'capture-limitation'
      : 'other'
  }
  if (
    [
      'page_horizontal_overflow',
      'page_horizontal_overflow_unattributed',
      'page_horizontal_overflow_expected_bleed',
      'hscroll_cannot_reach_end',
      'text_clipped',
      'content_clipped',
      'image_distortion',
      'image_zero_size',
      'image_overflow_viewport',
      'page_scroll_not_reaching_bottom',
    ].includes(code)
  ) {
    return 'layout'
  }
  if (code === 'broken_image') {
    const srcs = (issue.detail ?? []).map((entry) => entry.src).filter(Boolean)
    if (srcs.length > 0 && srcs.every(isPlaceholderUrl)) return 'placeholder-asset'
    return 'other'
  }
  if (code === 'broken_resource') {
    const items = issue.detail ?? []
    if (items.length > 0 && items.every((entry) => isPlaceholderUrl(entry.url))) return 'placeholder-asset'
    return 'other'
  }
  if (code === 'request_failed' || code === 'console_error') {
    const urls = (issue.detail ?? [])
      .map((entry) => entry.url ?? entry.location?.url ?? '')
      .filter(Boolean)
    if (urls.length > 0 && urls.every(isPlaceholderUrl)) return 'placeholder-asset'
    return 'other'
  }
  if (code === 'images_wait_timeout') return 'other'
  if (code === 'page_error') return 'other'
  return 'other'
}

function summarizeRawCase(browser, caseId) {
  const browserCase = browser.cases.find((item) => item.id === caseId)
  if (!browserCase) return null
  const profiles = {}
  for (const [profileId, profile] of Object.entries(browserCase.profiles)) {
    const codes = [...new Set((profile.issues ?? []).map((issue) => issue.code))].sort()
    profiles[profileId] = {
      status: profile.status,
      characterSet: profile.metrics?.document?.characterSet ?? null,
      compatMode: profile.metrics?.document?.compatMode ?? null,
      issueCodes: codes,
      screenshotTruncated: Boolean(profile.screenshot?.captureMode === 'viewport-fallback-max-dimension'),
      screenshotPath: profile.screenshot ? `L2-raw/${toPosix(profile.screenshot.relativePath)}` : null,
    }
  }
  return { status: browserCase.status, profiles }
}

function buildCaseRecords({ manifest, l1, browser, rawBrowser, profileIds, wechat, supplements }) {
  const supplementMap = new Map(supplements.map((entry) => [`${entry.caseId}|${entry.profileId}`, entry]))
  const records = []
  for (const [index, manifestCase] of manifest.cases.entries()) {
    const l1Report = l1.report.results[manifestCase.id]
    const browserCase = browser.cases[index]
    const wechatCase = wechat.cases[index]
    const categories = new Set()
    const externalUnloaded = l1Report.checks?.assets?.externalUnloaded ?? []
    const mermaidPlaceholder = (l1Report.warnings ?? []).some((warning) => warning.check === 'mermaid-runtime-render-deferred')
    if (externalUnloaded.length > 0 || mermaidPlaceholder) categories.add('placeholder-asset')
    const l1Errors = (l1Report.errors ?? []).map((error) => ({
      check: error.check ?? '',
      message: error.message ?? '',
    }))
    const warningsByCheck = {}
    for (const warning of l1Report.warnings ?? []) {
      const key = warning.check ?? 'warning'
      warningsByCheck[key] = (warningsByCheck[key] ?? 0) + 1
    }
    if (l1Errors.length > 0) {
      const allValidator = l1Errors.every((error) => error.check.startsWith('validator:'))
      categories.add(allValidator ? 'sample-markup' : 'other')
    }

    const profiles = {}
    for (const profileId of profileIds) {
      const profile = browserCase.profiles[profileId]
      const issues = (profile.issues ?? []).map((issue) => {
        const category = classifyBrowserIssue(issue)
        categories.add(category)
        return {
          severity: issue.severity,
          code: issue.code,
          category,
          message: issue.message,
        }
      })
      const supplement = supplementMap.get(`${manifestCase.id}|${profileId}`)
      let screenshot = null
      if (profile.screenshot) {
        const captureMode = profile.screenshot.captureMode ?? null
        screenshot = {
          source: 'L2-hosted',
          relativePath: `L2-hosted/${toPosix(profile.screenshot.relativePath)}`,
          width: profile.screenshot.width ?? null,
          height: profile.screenshot.height ?? null,
          fullPage: profile.screenshot.fullPage !== false,
          captureMode,
          declaredPageHeight: profile.screenshot.declaredPageHeight ?? null,
          note:
            captureMode === 'viewport-fallback-max-dimension'
              ? `长图截断标记：整页 ${profile.screenshot.declaredPageHeight ?? '—'}px 超过浏览器单图 32767px 上限，保留 L2 视口原图与完整指标。`
              : profile.screenshot.captureNote ?? null,
        }
      } else if (supplement) {
        screenshot = {
          source: 'supplemental',
          relativePath: supplement.png,
          width: supplement.width,
          height: supplement.height,
          fullPage: true,
          captureMode: 'segmented-real-engine-composite',
          note: 'L2 未产出截图；此图为集成层真实引擎分段采集并原尺寸合成，未改写 L2 原始结果。',
        }
      }
      profiles[profileId] = {
        status: profile.status,
        issues,
        screenshot,
        metrics: {
          characterSet: profile.metrics?.document?.characterSet ?? null,
          compatMode: profile.metrics?.document?.compatMode ?? null,
          documentWidth: profile.metrics?.document?.scrollWidth ?? null,
          documentHeight: profile.metrics?.document?.scrollHeight ?? null,
          brokenImages: (profile.metrics?.images ?? []).filter((image) => !image.loaded && !image.placeholderHost).length,
          pageHorizontalOverflow: profile.metrics?.overflow?.pageHorizontalOverflow ?? null,
        },
      }
    }
    const record = {
      id: manifestCase.id,
      component: manifestCase.component,
      title: manifestCase.title,
      staticStatus: manifestCase.staticStatus,
      l1: {
        errors: l1Errors,
        warningCount: l1Report.warnings?.length ?? 0,
        warningsByCheck,
        externalUnloaded,
        mermaidPlaceholder,
        links: {
          input: `L1/cases/${manifestCase.id}/input.md`,
          output: `L1/cases/${manifestCase.id}/output.html`,
          report: `L1/cases/${manifestCase.id}/report.json`,
        },
      },
      browserStatus: browserCase.status,
      browserRawBare: summarizeRawCase(rawBrowser, manifestCase.id),
      profiles,
      wechat: {
        status: wechatCase.status,
        reason: wechatCase.readback?.reason ?? 'no-real-readback',
      },
      realDevices: browser.realDevice.platforms.map((platform) => ({
        id: platform.id,
        label: platform.label,
        status: platform.status,
      })),
      categories: [...categories].sort(),
    }
    records.push(record)
  }
  return records
}

function buildCategorySummary(cases) {
  const counts = {}
  for (const def of CATEGORY_DEFS) counts[def.id] = []
  for (const item of cases) {
    for (const category of item.categories) {
      if (!counts[category]) counts[category] = []
      counts[category].push(item.id)
    }
  }
  return CATEGORY_DEFS.map((def) => ({
    ...def,
    count: counts[def.id]?.length ?? 0,
    cases: counts[def.id] ?? [],
  })).filter((entry) => entry.count > 0)
}

function badge(status) {
  return `<span class="badge ${escapeAttr(status)}">${escapeHtml(STATUS_LABEL[status] ?? status)}</span>`
}

function renderMasterHtml({ summary, cases, browser, profileIds }) {
  const profileMeta = Object.fromEntries(browser.profiles.map((profile) => [profile.id, profile]))
  const categoryLabel = new Map(CATEGORY_DEFS.map((def) => [def.id, def.label]))
  const summaryRows = cases
    .map((item) => {
      const viewportCells = profileIds
        .map((profileId) => {
          const profile = item.profiles[profileId]
          const hasShot = Boolean(profile.screenshot)
          return `<td class="vp">${badge(profile.status)}${
            hasShot
              ? `<div class="small"><a href="#shot-${escapeAttr(item.id)}-${escapeAttr(profileId)}">${
                  profile.screenshot.source === 'supplemental' ? '补充图' : '原图'
                }</a></div>`
              : '<div class="small">无图</div>'
          }</td>`
        })
        .join('')
      const categories = item.categories.length
        ? item.categories.map((id) => `<span class="tag">${escapeHtml(categoryLabel.get(id) ?? id)}</span>`).join(' ')
        : '<span class="small">无（仅静态提示）</span>'
      return `<tr data-case-id="${escapeAttr(item.id)}">
        <td><a href="#case-${escapeAttr(item.id)}"><code>${escapeHtml(item.id)}</code></a><div class="small">${escapeHtml(item.title)}</div></td>
        <td>${escapeHtml(item.component)}</td>
        <td>${badge(item.staticStatus)}</td>
        ${viewportCells}
        <td>${badge(item.wechat.status)}<div class="small">无读回</div></td>
        <td>${badge('untested')}<div class="small">Android / iOS / 鸿蒙</div></td>
        <td>${categories}</td>
      </tr>`
    })
    .join('\n')

  const caseSections = cases
    .map((item) => {
      const l1Errors =
        item.l1.errors.length > 0
          ? `<ul class="issues">${item.l1.errors
              .map((error) => `<li><b>${escapeHtml(error.check)}</b>：${escapeHtml(error.message)}</li>`)
              .join('')}</ul>`
          : '<div class="small">无 L1 error。</div>'
      const externalInfo =
        item.l1.externalUnloaded.length > 0
          ? `<div class="small">外链占位素材未加载（${item.l1.externalUnloaded.length}）：${escapeHtml(
              item.l1.externalUnloaded.join('、'),
            )}</div>`
          : ''
      const mermaidInfo = item.l1.mermaidPlaceholder
        ? '<div class="small">Mermaid 静态产物为 data-swx-mermaid 占位符，真实出图依赖 service 管线。</div>'
        : ''
      const rawProfiles = item.browserRawBare?.profiles ?? {}
      const rawCharset = Object.entries(rawProfiles)
        .filter(([, profile]) => profile.issueCodes.includes('charset_mojibake'))
        .map(([profileId]) => profileId)
      const rawTruncated = Object.entries(rawProfiles)
        .filter(([, profile]) => profile.screenshotTruncated)
        .map(([profileId]) => profileId)
      const rawInfo = item.browserRawBare
        ? `<div class="small">裸片段 L2-raw：${badge(item.browserRawBare.status)}；编码乱码视口 ${
            rawCharset.length ? escapeHtml(rawCharset.join('、')) : '无'
          }；长图截断视口 ${rawTruncated.length ? escapeHtml(rawTruncated.join('、')) : '无'}；<a href="L2-raw/matrix.html">原始矩阵</a> / <a href="L2-raw/browser.json">原始结果</a></div>`
        : ''
      const warningSummary = Object.entries(item.l1.warningsByCheck)
        .map(([check, count]) => `${check}×${count}`)
        .join('、')
      const viewportCards = profileIds
        .map((profileId) => {
          const profile = item.profiles[profileId]
          const meta = profileMeta[profileId]
          const shot = profile.screenshot
          const imageBlock = shot
            ? `<a href="${escapeAttr(shot.relativePath)}" target="_blank" rel="noopener"><img class="shot" src="${escapeAttr(
                shot.relativePath,
              )}" alt="${escapeHtml(item.id)} ${escapeHtml(profileId)} 视口原图" loading="lazy"></a>
               <div class="small"><a href="${escapeAttr(shot.relativePath)}" target="_blank" rel="noopener">打开原图</a>：${escapeHtml(
                 shot.relativePath,
               )}${shot.width ? `（${shot.width}×${shot.height}）` : ''}${
                 shot.note ? ` · ${escapeHtml(shot.note)}` : ''
               }</div>`
            : '<div class="small">该视口没有可用截图。</div>'
          const issuesHtml = profile.issues.length
            ? `<ul class="issues">${profile.issues
                .map(
                  (issue) =>
                    `<li>${badge(issue.severity)} <span class="tag">${escapeHtml(
                      categoryLabel.get(issue.category) ?? issue.category,
                    )}</span> <b>${escapeHtml(issue.code)}</b>：${escapeHtml(issue.message)}</li>`,
                )
                .join('')}</ul>`
            : '<div class="small">无问题</div>'
          const metrics = profile.metrics
          const metricsLine = metrics.documentHeight
            ? `编码 ${metrics.characterSet ?? '—'} / ${metrics.compatMode ?? '—'} ｜ 文档 ${metrics.documentWidth ?? '—'}×${
                metrics.documentHeight
              } ｜ 非占位断图 ${metrics.brokenImages} ｜ 横向溢出 ${metrics.pageHorizontalOverflow ?? '—'}px`
            : 'L2 在该视口未产出布局指标（见 L2-hosted/browser.json）'
          return `<div class="card" id="shot-${escapeAttr(item.id)}-${escapeAttr(profileId)}">
            <h4>${escapeHtml(meta?.label ?? profileId)} ${badge(profile.status)}</h4>
            ${imageBlock}
            <div class="small">${escapeHtml(metricsLine)}</div>
            ${issuesHtml}
          </div>`
        })
        .join('\n')
      const wechatBlock = `<div class="row"><b>微信读回（L3）</b>${badge(item.wechat.status)} <span class="small">原因：${escapeHtml(
        item.wechat.reason,
      )}（未访问微信、未读取凭据、无真实读回快照，不伪造结论）</span></div>`
      const realBlock = `<div class="row"><b>真机</b>${item.realDevices
        .map((device) => `${escapeHtml(device.label)} ${badge(device.status)}`)
        .join(' ')}<span class="small"> 浏览器仿真不能替代微信 Android / iOS / 鸿蒙真机。</span></div>`
      return `<section class="case" id="case-${escapeAttr(item.id)}" data-case-id="${escapeAttr(item.id)}">
        <h2>${escapeHtml(item.title)} <span class="small"><code>${escapeHtml(item.id)}</code> · 组件 ${escapeHtml(
          item.component,
        )}</span></h2>
        <p>静态层 ${badge(item.staticStatus)} ｜ 浏览器层 ${badge(item.browserStatus)} ｜ 微信读回 ${badge(
          item.wechat.status,
        )} ｜ 真机 ${badge('untested')}</p>
        <div class="l1box">
          <div class="row"><b>L1 失败原因</b></div>
          ${l1Errors}
          ${externalInfo}
          ${mermaidInfo}
          ${rawInfo}
          <div class="small">L1 warning ${item.l1.warningCount} 条${
            warningSummary ? `（${escapeHtml(warningSummary)}）` : ''
          } · 原始证据：<a href="${escapeAttr(item.l1.links.input)}">input.md</a> / <a href="${escapeAttr(
            item.l1.links.output,
          )}">output.html</a> / <a href="${escapeAttr(item.l1.links.report)}">report.json</a></div>
        </div>
        ${wechatBlock}
        ${realBlock}
        <div class="cards">${viewportCards}</div>
      </section>`
    })
    .join('\n')

  const categoryHtml = summary.categories
    .map(
      (category) =>
        `<li><b>${escapeHtml(category.label)}</b>（${category.count} 例）：${escapeHtml(category.description)}<div class="small">${
          category.cases.map((id) => `<a href="#case-${escapeAttr(id)}"><code>${escapeHtml(id)}</code></a>`).join('、')
        }</div></li>`,
    )
    .join('')
  const realDevicesHtml = browser.realDevice.platforms
    .map(
      (platform) =>
        `<li><b>${escapeHtml(platform.label)}</b>：${badge(platform.status)} ${escapeHtml(platform.reason ?? '未采集，不代表通过。')}</li>`,
    )
    .join('')
  const failuresHtml = cases
    .filter((item) => item.staticStatus === 'fail' || item.browserStatus === 'fail')
    .map((item) => {
      const reasons = []
      if (item.staticStatus === 'fail') {
        reasons.push(`L1：${item.l1.errors.map((error) => `${error.check} ${error.message}`).join('；') || '静态检查失败'}`)
      }
      if (item.browserStatus === 'fail') {
        const failProfiles = profileIds
          .filter((pid) => item.profiles[pid].status === 'fail')
          .map(
            (pid) =>
              `${pid}:${[
                ...new Set(
                  item.profiles[pid].issues.filter((issue) => issue.severity === 'fail').map((issue) => issue.code),
                ),
              ].join('/')}`,
          )
        reasons.push(`L2：${failProfiles.join('；') || '浏览器检查失败'}`)
      }
      return `<li><a href="#case-${escapeAttr(item.id)}"><code>${escapeHtml(item.id)}</code></a>：${escapeHtml(
        reasons.join(' ｜ '),
      )}</li>`
    })
    .join('')
  const causal = summary.causal
  const causalRows = [
    ['rawBare', '裸片段：无 doctype / 无 charset / 无 viewport'],
    ['charsetOnly', '仅加 <meta charset="utf-8">，不加 doctype（保持 BackCompat）'],
    ['standardHost', 'UTF-8 标准宿主：doctype + charset + viewport + 原样嵌入片段，无修复 CSS'],
  ]
    .map(([key, label]) => {
      const variant = causal.variants[key]
      const text = variant.textCheck
      const mojibakeCount = Object.values(variant.profiles).filter((profile) =>
        profile.issueCodes.includes('charset_mojibake'),
      ).length
      const webkitStatuses = Object.entries(variant.profiles)
        .filter(([profileId]) => profileId.startsWith('webkit'))
        .map(([profileId, profile]) => `${profileId} ${STATUS_LABEL[profile.status] ?? profile.status}`)
        .join('；')
      const chromiumStatuses = Object.entries(variant.profiles)
        .filter(([profileId]) => profileId.startsWith('chromium'))
        .map(([profileId, profile]) => `${profileId} ${STATUS_LABEL[profile.status] ?? profile.status}`)
        .join('；')
      const shot = variant.profiles['webkit-390']?.screenshot ?? Object.values(variant.profiles).find((profile) => profile.screenshot)?.screenshot
      const shotCell = shot
        ? `<a href="${escapeAttr(shot.relativePath)}" target="_blank" rel="noopener">原图</a> <span class="small">${shot.width}×${shot.height}${
            shot.sha256 ? ` · sha256 ${escapeHtml(shot.sha256.slice(0, 12))}…` : ''
          }</span>`
        : '无'
      return `<tr>
        <td>${escapeHtml(label)}</td>
        <td><code>${escapeHtml(text.characterSet)}</code></td>
        <td><code>${escapeHtml(text.compatMode)}</code> / doctype=${text.doctype ? '有' : '无'}</td>
        <td>${escapeHtml(webkitStatuses)}<div class="small">Chromium：${escapeHtml(chromiumStatuses)}</div></td>
        <td>${mojibakeCount} 个</td>
        <td>${text.hasHan ? '中文 Han 正常' : '未检出正常中文（乱码）'}<div class="small">${escapeHtml(text.textSample)}</div></td>
        <td>${shotCell}</td>
      </tr>`
    })
    .join('\n')
  const raw = summary.rawBare
  const rawMojibakeCases = raw.charsetMojibakeCases.map((entry) => entry.id)
  const rawTruncatedCases = raw.screenshotTruncatedCases.map((entry) => entry.id)

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>StyleWX 兼容性总矩阵（静态 × 五视口 × 微信读回 × 真机）</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color: #1f2328; background: #f6f7f9; line-height: 1.6; }
  h1 { font-size: 24px; margin: 0 0 8px; }
  h2 { font-size: 18px; margin: 0 0 8px; }
  h3 { font-size: 16px; margin: 0 0 8px; }
  h4 { font-size: 14px; margin: 0 0 8px; }
  a { color: #0969da; }
  code { background: #eef1f4; padding: 1px 5px; border-radius: 4px; font-size: 12px; }
  .small { font-size: 12px; color: #57606a; }
  .meta, .notice, .case, .l1box { background: #fff; border: 1px solid #d0d7de; border-radius: 8px; padding: 14px 18px; margin-bottom: 18px; }
  .notice { background: #fff8c5; border-color: #d4a72c; }
  .meta ul, .notice ul { margin: 6px 0 0; padding-left: 20px; }
  .badge { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; border: 1px solid transparent; white-space: nowrap; }
  .badge.pass { background: #dafbe1; color: #116329; border-color: #a4e7b5; }
  .badge.warn { background: #fff8c5; color: #7d4e00; border-color: #e6c75a; }
  .badge.fail { background: #ffebe9; color: #a40808; border-color: #ffb3ad; }
  .badge.untested { background: #eaeef2; color: #57606a; border-color: #c9d1d9; }
  .tag { display: inline-block; padding: 0 6px; border-radius: 4px; background: #eaeef2; color: #424a53; font-size: 11px; }
  table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #d0d7de; border-radius: 8px; overflow: hidden; margin-bottom: 18px; }
  th, td { padding: 7px 8px; border-bottom: 1px solid #e1e4e8; text-align: left; vertical-align: top; font-size: 12px; }
  th { background: #f0f3f6; font-weight: 600; }
  tr:last-child td { border-bottom: 0; }
  td.vp { min-width: 64px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 14px; margin-top: 12px; }
  .card { border: 1px solid #d8dee4; border-radius: 8px; padding: 12px; background: #fbfcfd; }
  .shot { display: block; max-width: 100%; height: auto; max-height: 420px; border: 1px solid #d0d7de; border-radius: 4px; background: #fff; margin-bottom: 6px; object-fit: contain; }
  .issues { padding-left: 18px; margin: 6px 0; font-size: 12px; }
  .row { margin: 6px 0; font-size: 13px; }
  .l1box { background: #fbfcfd; border-color: #d8dee4; padding: 10px 12px; margin: 10px 0; }
  .case h2 .small { font-weight: 400; margin-left: 8px; }
  details { margin-top: 10px; }
  pre { white-space: pre-wrap; word-break: break-word; background: #f6f8fa; border: 1px solid #e1e4e8; border-radius: 4px; padding: 8px; font-size: 11px; max-height: 360px; overflow: auto; }
</style>
</head>
<body>
<h1>StyleWX 兼容性总矩阵（UTF-8 标准宿主）</h1>
<div class="small">生成时间：${escapeHtml(summary.startedAt)} ｜ 主题：<code>${escapeHtml(summary.theme)}</code> ｜ 用例：${summary.verification.caseCount} 个 ID 已核对 ｜ 主矩阵五视口图：${summary.verification.viewportImages} 张（L2-hosted ${summary.verification.l2Screenshots} + 补充 ${summary.verification.supplementalScreenshots}；裸片段 L2-raw ${summary.verification.rawL2Screenshots} 张单独保留）</div>

<div class="notice">
  <b>宿主口径与范围：</b>
  <ul>
    <li><b>主矩阵使用 UTF-8 标准 HTML 宿主：</b>每个 L1 原始片段原样嵌入 <code>&lt;!doctype html&gt;</code> + <code>&lt;meta charset="utf-8"&gt;</code> + <code>viewport</code> 宿主，无修复 CSS，同目录保持相对资源基准；原文与嵌入片段 SHA-256 逐一核对（<a href="hosted-sample/host-meta.json">host-meta.json</a>）。宿主核验：${summary.hostVerification.hosted.okCases}/${summary.hostVerification.hosted.totalCases} 例 characterSet=UTF-8、compatMode=CSS1Compat、doctype 存在、中文正常。</li>
    <li><b>裸片段原始结果与长图截断标记保留：</b>L2-raw 为未包宿主的原始片段结果（<a href="L2-raw/matrix.html">原始矩阵</a> / <a href="L2-raw/browser.json">原始结果</a> / <a href="L2-raw/anomaly-index.json">异常索引</a>），其中 ${rawMojibakeCases.length} 例出现 <code>charset_mojibake</code>，${rawTruncatedCases.length} 例有 <code>screenshot_truncated</code> 标记；主矩阵继续保留长图截断标记，不改写原始结果。</li>
    <li><b>示例外链未加载：</b><code>example.com</code> 等示例占位外链/背景图未加载，记为占位外链未验并 <code>warn</code>，<b>不能称图片正常</b>，也不等同布局缺陷。</li>
    <li><b>真机未测：</b>微信 Android / iOS / 鸿蒙全部为“未测”，浏览器仿真不代表真机客户端结论。</li>
    ${realDevicesHtml}
    <li><b>微信读回未测：</b>本流程没有微信凭据、没有外部账号、不访问微信，也没有导入任何真实读回快照；L3 对 ${summary.wechat.total} 例全部明确标记 <code>untested</code>（<code>no-real-readback</code>），不伪造 pass。</li>
  </ul>
</div>

<div class="meta" id="causal">
  <h3>编码因果对照（同一例 <code>${escapeHtml(causal.sourceCaseId)}</code>）</h3>
  <p class="small">${escapeHtml(causal.conclusion)}</p>
  <table>
    <thead><tr><th>变体</th><th>characterSet</th><th>文档模式</th><th>浏览器状态</th><th>charset_mojibake</th><th>中文内容检查（WebKit innerText）</th><th>WebKit-390 截图</th></tr></thead>
    <tbody>${causalRows}</tbody>
  </table>
  <div class="small">完整对照与截图哈希：<a href="causal/comparison.json">causal/comparison.json</a>；宿主核验：<a href="hosted-sample/host-verification.json">host-verification.json</a>。</div>
</div>

<div class="meta">
  <b>集成结果（程序状态：${summary.status === 'completed' ? '完成，无程序故障' : escapeHtml(summary.status)}）</b>
  <ul>
    <li>L1：通过 ${summary.sampleFindings.l1.pass} ｜ 注意 ${summary.sampleFindings.l1.warn} ｜ 失败 ${summary.sampleFindings.l1.fail}（真实样刊 fail 仍继续调用 L2/L3 并产出完整报告）</li>
    <li>L2 主矩阵（L2-hosted）：通过 ${summary.sampleFindings.l2.pass} ｜ 注意 ${summary.sampleFindings.l2.warn} ｜ 失败 ${summary.sampleFindings.l2.fail} ｜ 截图 ${summary.sampleFindings.l2.screenshotCount} 张 + 补充 ${summary.verification.supplementalScreenshots} 张；占位外链用例 ${summary.sampleFindings.l2.casesWithPlaceholderExternal} ｜ 编码乱码 ${summary.sampleFindings.l2.casesWithCharsetMojibake} ｜ 长图截断 ${summary.sampleFindings.l2.casesWithScreenshotTruncated}</li>
    <li>L2 裸片段（L2-raw 保留）：通过 ${summary.sampleFindings.l2Raw.pass} ｜ 注意 ${summary.sampleFindings.l2Raw.warn} ｜ 失败 ${summary.sampleFindings.l2Raw.fail} ｜ 截图 ${summary.sampleFindings.l2Raw.screenshotCount} 张；占位外链用例 ${summary.sampleFindings.l2Raw.casesWithPlaceholderExternal} ｜ 编码乱码 ${summary.sampleFindings.l2Raw.casesWithCharsetMojibake} ｜ 长图截断 ${summary.sampleFindings.l2Raw.casesWithScreenshotTruncated}</li>
    <li>L3：共 ${summary.wechat.total} 例，全部未测（无真实读回）；真机：全部未测</li>
    <li>核对：用例 ID ${summary.verification.caseCount}/${summary.verification.expectedCaseCount}，跨层一致=${summary.verification.caseIdsMatch ? '是' : '否'}；主矩阵视口原图 ${summary.verification.viewportImages}/${summary.verification.expectedViewportImages}，截图文件与链接校验=${summary.verification.allScreenshotLinksExist ? '通过' : '失败'}，本地链接检查=${summary.verification.localLinksChecked} 处</li>
    <li>证据入口：<a href="L1/l1-report.json">L1 静态报告</a> ｜ <a href="L2-hosted/browser.json">L2-hosted 浏览器结果</a> ｜ <a href="L2-hosted/matrix.html">L2-hosted 矩阵</a> ｜ <a href="L2-hosted/anomaly-index.json">L2-hosted 异常索引</a> ｜ <a href="L2-raw/browser.json">L2-raw 裸片段结果</a> ｜ <a href="L3/wechat.json">L3 微信只读核对</a> ｜ <a href="supplemental/supplement.json">补充截图元数据</a> ｜ <a href="summary.json">summary.json</a></li>
  </ul>
</div>

<div class="meta">
  <b>问题分类（区分占位素材与布局问题）</b>
  <ul>${categoryHtml}</ul>
  <details><summary>主矩阵全部 fail 用例与直接原因</summary><ul>${failuresHtml}</ul></details>
</div>

<h3>逐例总矩阵</h3>
<table>
  <thead>
    <tr>
      <th>用例</th><th>组件</th><th>L1 静态</th>
      ${browser.profiles.map((profile) => `<th>${escapeHtml(profile.label)}</th>`).join('')}
      <th>L3 微信读回</th><th>真机</th><th>问题分类</th>
    </tr>
  </thead>
  <tbody>
${summaryRows}
  </tbody>
</table>

<h3>逐例详情与原始证据</h3>
${caseSections}

<section class="case" id="real-device">
  <h2>真机（全部未测）</h2>
  <p>微信 Android / iOS / 鸿蒙真机均未接入，全部标记 ${badge('untested')}。本次只完成真实 Playwright Chromium / WebKit 五视口仿真与 L1 静态检查；不能替代微信客户端真机结论。</p>
  <ul>${realDevicesHtml}</ul>
</section>
</body>
</html>
`
}

function verifyReportAndLinks(outDir, html, cases, profileIds, browser) {
  const expectedCaseIds = cases.map((item) => item.id)
  const screenshotPaths = []
  for (const item of cases) {
    for (const profileId of profileIds) {
      const shot = item.profiles[profileId].screenshot
      assert(shot, 'report', `用例 ${item.id}/${profileId} 缺少视口图`)
      assert(existsSync(join(outDir, shot.relativePath)), 'report', `视口图不存在：${shot.relativePath}`)
      const size = pngSize(join(outDir, shot.relativePath))
      assert(size, 'report', `视口图不是合法 PNG：${shot.relativePath}`)
      if (shot.width != null) assert(size.width === shot.width, 'report', `视口图宽度不符：${shot.relativePath}`)
      if (shot.height != null) assert(size.height === shot.height, 'report', `视口图高度不符：${shot.relativePath}`)
      screenshotPaths.push(shot.relativePath)
    }
  }
  const uniqueScreenshotPaths = [...new Set(screenshotPaths)]
  assert(
    uniqueScreenshotPaths.length === EXPECTED_CASE_COUNT * EXPECTED_VIEWPORT_COUNT,
    'report',
    `视口原图应有 ${EXPECTED_CASE_COUNT * EXPECTED_VIEWPORT_COUNT} 张，实际 ${uniqueScreenshotPaths.length}`,
  )
  assert(
    Object.keys(cases.reduce((acc, item) => ({ ...acc, [item.id]: true }), {})).length === cases.length,
    'report',
    '用例 ID 不唯一',
  )
  for (const id of expectedCaseIds) {
    assert(html.includes(`id="case-${id}"`), 'report', `总矩阵缺少用例锚点：${id}`)
    assert(html.includes(`data-case-id="${id}"`), 'report', `总矩阵缺少用例行：${id}`)
  }
  for (const rel of uniqueScreenshotPaths) {
    assert(html.includes(`href="${rel}"`), 'report', `总矩阵缺少原图链接：${rel}`)
    assert(html.includes(`src="${rel}"`), 'report', `总矩阵缺少原图展示：${rel}`)
  }

  const attrPattern = /(?:href|src)\s*=\s*"([^"]*)"/g
  const localFiles = new Set()
  let localLinksChecked = 0
  for (const match of html.matchAll(attrPattern)) {
    const raw = decodeHtmlAttr(match[1])
    if (!raw || raw.startsWith('#')) continue
    if (/^(?:https?:|data:|mailto:|javascript:)/i.test(raw)) continue
    if (isAbsolute(raw) || /^[A-Za-z]:/.test(raw) || raw.startsWith('/')) {
      fail('report', `总矩阵包含绝对链接：${raw}`)
    }
    const clean = raw.split('#')[0].split('?')[0]
    if (!clean) continue
    const abs = resolve(outDir, clean)
    const relCheck = relative(outDir, abs)
    assert(relCheck && !relCheck.startsWith('..') && !isAbsolute(relCheck), 'report', `本地链接越界：${raw}`)
    assert(existsSync(abs) && statSync(abs).isFile(), 'report', `本地链接目标不存在：${raw}`)
    localFiles.add(toPosix(relCheck))
    localLinksChecked += 1
  }
  return {
    localLinksChecked,
    localFilesChecked: localFiles.size,
    allLocalLinksExist: true,
    allScreenshotLinksExist: true,
    screenshotLinksChecked: uniqueScreenshotPaths.length,
  }
}

function createZip(outDir, zipArg) {
  const zipPath = resolve(zipArg)
  const rel = relative(outDir, zipPath)
  if (rel && !rel.startsWith('..') && !isAbsolute(rel)) {
    throw new Error(`--zip 不得位于输出目录内部：${zipPath}`)
  }
  if (existsSync(zipPath) && statSync(zipPath).isDirectory()) {
    throw new Error(`zip 目标不能是目录：${zipPath}`)
  }
  mkdirSync(dirname(zipPath), { recursive: true })
  if (existsSync(zipPath)) rmSync(zipPath, { force: true })
  const result = spawnSync('zip', ['-q', '-r', '-X', zipPath, '.'], {
    cwd: outDir,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  })
  if (result.error) {
    throw new Error(`无法执行 zip 命令（可传 --no-zip 跳过打包）：${result.error.message}`)
  }
  if (result.status !== 0) {
    throw new Error(`zip 打包失败（退出码 ${result.status}）：${(result.stderr || result.stdout || '').trim().slice(0, 500)}`)
  }
  const stat = statSync(zipPath)
  if (!stat.isFile() || stat.size === 0) throw new Error(`zip 打包结果为空：${zipPath}`)
  return { path: zipPath, bytes: stat.size }
}

async function main() {
  let args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`compat 集成：${error instanceof Error ? error.message : String(error)}`)
    console.error(usage())
    process.exit(2)
  }
  if (args.help) {
    process.stdout.write(`${usage()}\n`)
    return
  }

  const startedAt = new Date().toISOString()
  let outDir = null
  const layerRecords = []
  try {
    outDir = prepareOutputDir(args.out)
    const sampleDir = join(outDir, 'L1')
    const rawL2Dir = join(outDir, 'L2-raw')
    const hostedL2Dir = join(outDir, 'L2-hosted')
    const causalRoot = join(outDir, 'causal')
    const causalL2Dir = join(causalRoot, 'L2')
    const l3OutDir = join(outDir, 'L3')
    const logsDir = join(outDir, 'logs')

    console.log(`[compat] L1 样刊生成与静态检查 → ${sampleDir}`)
    layerRecords.push(
      runLayer('l1', LAYERS.l1.script, ['--out', sampleDir, '--theme', args.theme], join(logsDir, 'L1.log')),
    )
    const l1 = validateL1(outDir, args.theme)
    console.log(
      `[compat] L1 完成：${l1.manifest.cases.length} 例（pass=${l1.summary.pass} warn=${l1.summary.warn} fail=${l1.summary.fail}）；继续执行 L2/L3`,
    )

    console.log(`[compat] L2 裸片段原始检查（保留 charset/截断标记）→ ${rawL2Dir}`)
    layerRecords.push(
      runLayer(
        'l2-raw',
        LAYERS.l2.script,
        ['--sample', sampleDir, '--out', rawL2Dir, '--report-only'],
        join(logsDir, 'L2-raw.log'),
      ),
    )
    const rawL2 = validateL2(outDir, 'L2-raw', l1.manifest)
    console.log(
      `[compat] L2-raw 完成：${rawL2.browser.cases.length} 例，截图 ${rawL2.browser.summary.screenshotCount} 张（pass=${rawL2.browser.summary.pass} warn=${rawL2.browser.summary.warn} fail=${rawL2.browser.summary.fail}）；编码乱码用例 ${rawL2.browser.summary.casesWithCharsetMojibake}，长图截断 ${rawL2.browser.summary.casesWithScreenshotTruncated}`,
    )

    const causal = buildCausalSample(outDir, l1)
    console.log(`[compat] 编码因果对照：同一 ${causal.meta.sourceCaseId} 只加 charset 不改文档模式 → ${join(causalRoot, 'L2')}`)
    layerRecords.push(
      runLayer(
        'causal-l2',
        LAYERS.l2.script,
        ['--sample', causal.sampleDir, '--out', causalL2Dir, '--report-only'],
        join(logsDir, 'causal-L2.log'),
      ),
    )
    const causalL2 = validateL2(outDir, 'causal/L2', causal.manifest)
    assert(
      collectIssueCases(rawL2.browser, 'charset_mojibake').length > 0,
      'causal',
      'L2-raw 未记录任何 charset_mojibake，无法建立裸片段编码对照',
    )

    const hosted = buildHostedSample(outDir, l1)
    console.log(`[compat] L2 宿主矩阵（UTF-8 标准 HTML 宿主，原样嵌入片段）→ ${hostedL2Dir}`)
    layerRecords.push(
      runLayer(
        'l2-hosted',
        LAYERS.l2.script,
        ['--sample', hosted.dir, '--out', hostedL2Dir, '--report-only'],
        join(logsDir, 'L2-hosted.log'),
      ),
    )
    const hostedL2 = validateL2(outDir, 'L2-hosted', hosted.manifest, { requireHosted: true })
    console.log(
      `[compat] L2-hosted 完成：${hostedL2.browser.cases.length} 例，截图 ${hostedL2.browser.summary.screenshotCount} 张（pass=${hostedL2.browser.summary.pass} warn=${hostedL2.browser.summary.warn} fail=${hostedL2.browser.summary.fail}）；编码乱码用例 ${hostedL2.browser.summary.casesWithCharsetMojibake}，长图截断 ${hostedL2.browser.summary.casesWithScreenshotTruncated}`,
    )
    const hostVerification = await verifyHostedAndCausalChinese(
      outDir,
      hosted,
      { sampleDir: causal.sampleDir, meta: causal.meta },
      l1,
    )
    const causalComparison = buildCausalComparison(outDir, rawL2, causalL2, hostVerification, causal)
    console.log('[compat] 宿主核验：characterSet=UTF-8 / compatMode=CSS1Compat / 中文文本检查通过；编码因果对照已写入 causal/comparison.json')

    console.log(`[compat] L3 微信只读核对（无读回，不访问微信）→ ${join(l3OutDir, 'wechat.json')}`)
    layerRecords.push(
      runLayer(
        'l3',
        LAYERS.l3.script,
        ['--dir', sampleDir, '--out', join(l3OutDir, 'wechat.json')],
        join(logsDir, 'L3.log'),
      ),
    )
    const l3 = validateL3(outDir, l1.manifest)
    console.log(`[compat] L3 完成：${l3.wechat.cases.length} 例全部 untested（no-real-readback）`)

    const missingShots = findMissingShots(hostedL2.browser, hostedL2.profileIds)
    if (missingShots.length > 0) {
      console.log(`[compat] L2-hosted 缺少 ${missingShots.length} 张视口截图；集成层用真实引擎分段补充（不修改 L2 原始输出）`)
    }
    const supplements = await captureSupplementalShots(outDir, hosted.dir, missingShots)
    const caseRecords = buildCaseRecords({
      manifest: l1.manifest,
      l1,
      browser: hostedL2.browser,
      rawBrowser: rawL2.browser,
      profileIds: hostedL2.profileIds,
      wechat: l3.wechat,
      supplements,
    })
    const categories = buildCategorySummary(caseRecords)
    const expectedViewportImages = EXPECTED_CASE_COUNT * EXPECTED_VIEWPORT_COUNT
    const hostedShotCount = hostedL2.referencedShots.size
    const rawShotCount = rawL2.referencedShots.size
    const supplementalCount = supplements.length
    const totalViewportImages = hostedShotCount + supplementalCount
    assert(caseRecords.length === EXPECTED_CASE_COUNT, 'report', `集成用例数应为 ${EXPECTED_CASE_COUNT}`)
    assert(
      rawShotCount === expectedViewportImages,
      'report',
      `L2-raw 原始视口图应为 ${expectedViewportImages} 张，实际 ${rawShotCount}`,
    )
    assert(
      totalViewportImages === expectedViewportImages,
      'report',
      `主矩阵视口原图应为 ${expectedViewportImages} 张（L2-hosted ${hostedShotCount} + 补充 ${supplementalCount}）`,
    )

    const pickSummary = (browser) => ({
      totalCases: browser.summary.totalCases,
      pass: browser.summary.pass,
      warn: browser.summary.warn,
      fail: browser.summary.fail,
      untested: browser.summary.untested,
      screenshotCount: browser.summary.screenshotCount,
      casesWithBrokenImages: browser.summary.casesWithBrokenImages,
      casesWithBrokenResources: browser.summary.casesWithBrokenResources,
      casesWithPlaceholderExternal: browser.summary.casesWithPlaceholderExternal,
      casesWithMermaidUnrendered: browser.summary.casesWithMermaidUnrendered,
      casesWithPlatformPlaceholder: browser.summary.casesWithPlatformPlaceholder,
      casesWithCharsetMojibake: browser.summary.casesWithCharsetMojibake,
      casesWithScreenshotTruncated: browser.summary.casesWithScreenshotTruncated,
      casesWithScreenshotMissing: browser.summary.casesWithScreenshotMissing,
      casesWithUnexpectedOverflow: browser.summary.casesWithUnexpectedOverflow,
      casesWithExpectedHscroll: browser.summary.casesWithExpectedHscroll,
    })
    const rawCharsetCases = collectIssueCases(rawL2.browser, 'charset_mojibake')
    const rawTruncatedCases = collectIssueCases(rawL2.browser, 'screenshot_truncated')

    const summary = {
      schemaVersion: 1,
      layer: 'integration',
      status: 'completed',
      theme: args.theme,
      startedAt,
      finishedAt: null,
      programFailures: [],
      exitCode: 0,
      sampleFindings: {
        l1: l1.summary,
        l2: pickSummary(hostedL2.browser),
        l2Raw: pickSummary(rawL2.browser),
        l3: l3.wechat.summary,
      },
      rawBare: {
        report: 'L2-raw/browser.json',
        matrix: 'L2-raw/matrix.html',
        anomalyIndex: 'L2-raw/anomaly-index.json',
        summary: pickSummary(rawL2.browser),
        charsetMojibakeCases: rawCharsetCases,
        screenshotTruncatedCases: rawTruncatedCases,
        note: '未包宿主的原始 L1 片段结果原样保留；WebKit 缺 charset 造成的乱码与长图截断标记均保留；不等于微信兼容失败。',
      },
      hosted: {
        sampleDir: 'hosted-sample',
        manifest: 'hosted-sample/manifest.json',
        hostMeta: 'hosted-sample/host-meta.json',
        hostVerification: 'hosted-sample/host-verification.json',
        report: 'L2-hosted/browser.json',
        matrix: 'L2-hosted/matrix.html',
        anomalyIndex: 'L2-hosted/anomaly-index.json',
        contactSheet: 'L2-hosted/contact-sheet.html',
        note: '主矩阵使用 UTF-8 标准 HTML 宿主（doctype、charset、viewport，无修复 CSS）原样嵌入 L1 片段；保持相对资源基准并核对原文 SHA-256。',
      },
      hostVerification,
      causal: causalComparison,
      wechat: {
        total: l3.wechat.summary.total,
        pass: l3.wechat.summary.pass,
        warn: l3.wechat.summary.warn,
        fail: l3.wechat.summary.fail,
        untested: l3.wechat.summary.untested,
        readbackInputs: l3.wechat.readbackInputs,
        note: '无真实读回；未访问微信、未读取凭据，全部 untested，不伪造读回数据。',
      },
      realDevices: {
        status: 'untested',
        platforms: hostedL2.browser.realDevice.platforms.map((platform) => ({
          id: platform.id,
          label: platform.label,
          status: platform.status,
          reason: platform.reason,
        })),
        note: '微信 Android / iOS / 鸿蒙真机均未测。',
      },
      verification: {
        expectedCaseCount: EXPECTED_CASE_COUNT,
        caseCount: caseRecords.length,
        caseIdsMatch: true,
        expectedViewportCount: EXPECTED_VIEWPORT_COUNT,
        expectedViewportImages,
        viewportImages: totalViewportImages,
        l2Screenshots: hostedShotCount,
        rawL2Screenshots: rawShotCount,
        supplementalScreenshots: supplementalCount,
        screenshotLinksChecked: 0,
        allScreenshotLinksExist: false,
        localLinksChecked: 0,
        localFilesChecked: 0,
        allLocalLinksExist: false,
      },
      categories,
      layers: {
        l1: {
          ...layerRecords[0],
          summary: l1.summary,
          manifest: 'L1/manifest.json',
          report: 'L1/l1-report.json',
        },
        l2Raw: {
          ...layerRecords[1],
          summary: rawL2.browser.summary,
          report: 'L2-raw/browser.json',
          matrix: 'L2-raw/matrix.html',
          anomalyIndex: 'L2-raw/anomaly-index.json',
        },
        causal: {
          ...layerRecords[2],
          sample: 'causal/sample/manifest.json',
          comparison: 'causal/comparison.json',
          report: 'causal/L2/browser.json',
        },
        l2: {
          ...layerRecords[3],
          summary: hostedL2.browser.summary,
          report: 'L2-hosted/browser.json',
          matrix: 'L2-hosted/matrix.html',
          anomalyIndex: 'L2-hosted/anomaly-index.json',
          contactSheet: 'L2-hosted/contact-sheet.html',
        },
        l3: {
          ...layerRecords[4],
          summary: l3.wechat.summary,
          report: 'L3/wechat.json',
        },
        supplement: {
          count: supplements.length,
          method: 'segmented-real-engine-composite',
          report: 'supplemental/supplement.json',
          note: '只在 L2-hosted 未产出截图的视口补充；长图 screenshot_truncated 标记的视口原图按 L2 原始输出保留，不覆盖。',
        },
      },
      cases: caseRecords,
    }

    let html = renderMasterHtml({
      summary,
      cases: caseRecords,
      browser: hostedL2.browser,
      profileIds: hostedL2.profileIds,
    })
    writeFileSync(join(outDir, 'index.html'), html, 'utf8')
    writeFileSync(join(outDir, 'matrix.html'), html, 'utf8')
    writeJson(join(outDir, 'summary.json'), summary)
    let linkCheck = verifyReportAndLinks(outDir, html, caseRecords, hostedL2.profileIds, hostedL2.browser)
    summary.verification = {
      ...summary.verification,
      ...linkCheck,
    }
    summary.finishedAt = new Date().toISOString()

    const hasSampleFailure =
      summary.sampleFindings.l1.fail > 0 || summary.sampleFindings.l2.fail > 0 || summary.sampleFindings.l3.fail > 0
    if (args.failOnSample && hasSampleFailure) summary.exitCode = 1
    writeJson(join(outDir, 'summary.json'), summary)
    html = renderMasterHtml({
      summary,
      cases: caseRecords,
      browser: hostedL2.browser,
      profileIds: hostedL2.profileIds,
    })
    writeFileSync(join(outDir, 'index.html'), html, 'utf8')
    writeFileSync(join(outDir, 'matrix.html'), html, 'utf8')
    linkCheck = verifyReportAndLinks(outDir, html, caseRecords, hostedL2.profileIds, hostedL2.browser)
    summary.verification = { ...summary.verification, ...linkCheck }
    writeJson(join(outDir, 'summary.json'), summary)

    let zipInfo = null
    if (!args.noZip) {
      const zipPath = args.zip || `${outDir}.zip`
      zipInfo = createZip(outDir, zipPath)
      console.log(`[compat] ZIP：${zipInfo.path}（${(zipInfo.bytes / 1024 / 1024).toFixed(1)} MB）`)
    }
    console.log(`[compat] 总矩阵：${join(outDir, 'index.html')}`)
    console.log(`[compat] 摘要：${join(outDir, 'summary.json')}`)
    console.log(
      `[compat] 结果：用例 ${caseRecords.length}/${EXPECTED_CASE_COUNT}，主矩阵五视口图 ${totalViewportImages}/${expectedViewportImages}（L2-hosted ${hostedShotCount} + 补充 ${supplementalCount}；L2-raw ${rawShotCount} 原样保留），L3 未测 ${l3.wechat.summary.untested}/${l3.wechat.summary.total}，真机全部未测`,
    )
    console.log(
      `[compat] 样刊发现（非程序故障）：L1 fail=${summary.sampleFindings.l1.fail}，L2-hosted fail=${summary.sampleFindings.l2.fail}，L2-raw 编码乱码用例=${rawCharsetCases.length} / 长图截断=${rawTruncatedCases.length}；主矩阵分类：${categories
        .map((category) => `${category.label}=${category.count}例`)
        .join('，')}`,
    )
    if (summary.exitCode !== 0) {
      console.error('[compat] --fail-on-sample 且样刊存在 fail，退出码 1（报告与 zip 已完整产出）')
      process.exitCode = 1
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const phase = error?.phase ?? 'integration'
    console.error(`[compat] 程序故障（${phase}）：${message}`)
    if (outDir && existsSync(outDir)) {
      try {
        writeJson(join(outDir, 'summary.json'), {
          schemaVersion: 1,
          layer: 'integration',
          status: 'program-failure',
          startedAt,
          finishedAt: new Date().toISOString(),
          programFailures: [{ phase, message }],
          layers: layerRecords,
          exitCode: 1,
        })
      } catch {
        // 保留原始错误；写失败摘要失败不覆盖程序故障退出码。
      }
    }
    process.exitCode = 1
  }
}

main()
