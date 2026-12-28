/**
 * 浏览器兼容层（L2）：真实 Playwright Chromium / WebKit 逐例加载约定样刊的 HTML，
 * 采集原始截图、浏览器版本、溢出/裁切、图片、滚动交互等可测指标，区分预期横滑与异常，
 * 产出 browser.json 与可浏览的中文矩阵 matrix.html。真机（微信 Android / iOS）一律另列未验。
 *
 * 用法：
 *   node scripts/compat/browser/check.mjs --sample <样刊DIR> --out <输出DIR>
 *
 * 样刊约定：<样刊DIR>/manifest.json 为 { version: 1, cases: [{ id, component, title, html, staticStatus }] }，
 * html 是相对样刊目录的 HTML 文件路径；staticStatus 取 pass / warn / fail / untested。
 *
 * 依赖：仓库根 node_modules 里的 playwright；首次使用前安装匹配浏览器：
 *   pnpm exec playwright install chromium webkit
 */
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium, webkit } from 'playwright'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '../../..')
const VALID_STATIC = new Set(['pass', 'warn', 'fail', 'untested'])
const STATUS_RANK = { pass: 0, warn: 1, fail: 2 }
const CODE_CATEGORY = {
  case_load_failed: 'load',
  images_wait_timeout: 'runtime',
  page_error: 'runtime',
  request_failed: 'runtime',
  console_error: 'runtime',
  page_horizontal_overflow: 'layout-overflow',
  page_horizontal_overflow_unattributed: 'layout-overflow',
  page_horizontal_overflow_expected_bleed: 'layout-expected',
  hscroll_cannot_reach_end: 'hscroll',
  broken_image: 'resource-broken',
  broken_resource: 'resource-broken',
  image_distortion: 'image',
  image_zero_size: 'image',
  image_overflow_viewport: 'image',
  text_clipped: 'clipping',
  content_clipped: 'clipping',
  page_scroll_not_reaching_bottom: 'scroll',
  placeholder_external_unloaded: 'placeholder-external',
  mermaid_unrendered: 'mermaid',
  platform_widget_placeholder: 'platform-placeholder',
  charset_mojibake: 'encoding',
  screenshot_failed: 'capture',
  screenshot_truncated: 'capture',
}

/** 固定矩阵：Chromium 360 / 412，WebKit 375 / 390 / 430。高度取对应机型的常见逻辑高度。 */
const PROFILES = [
  { id: 'chromium-360', engine: 'chromium', label: 'Chromium 360px', width: 360, height: 640 },
  { id: 'chromium-412', engine: 'chromium', label: 'Chromium 412px', width: 412, height: 732 },
  { id: 'webkit-375', engine: 'webkit', label: 'WebKit 375px', width: 375, height: 667 },
  { id: 'webkit-390', engine: 'webkit', label: 'WebKit 390px', width: 390, height: 844 },
  { id: 'webkit-430', engine: 'webkit', label: 'WebKit 430px', width: 430, height: 932 },
]

const REAL_DEVICE = [
  {
    id: 'wechat-android',
    label: '微信 Android 真机',
    status: 'untested',
    reason: '未接真机 / 微信客户端；Chromium 仿真不能替代微信 XWeb 的真机排版、图片加载与手势滚动。',
  },
  {
    id: 'wechat-ios',
    label: '微信 iOS 真机',
    status: 'untested',
    reason: '未接真机 / 微信客户端；WebKit 仿真不能替代微信 WKWebView 的真机排版、图片加载与手势滚动。',
  },
  {
    id: 'wechat-harmony',
    label: '微信鸿蒙 / 其他真机',
    status: 'untested',
    reason: '未采集；不代表通过。',
  },
]

function parseArgs(argv) {
  const args = { out: null, sample: null, reportOnly: false, help: false }
  const takeValue = (flag, i) => {
    const v = argv[i + 1]
    if (!v || v.startsWith('--')) throw new Error(`参数 ${flag} 缺少值`)
    return v
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--help' || a === '-h') args.help = true
    else if (a === '--out' || a === '-o') args.out = takeValue(a, i++)
    else if (a.startsWith('--out=')) args.out = a.slice('--out='.length)
    else if (['--sample', '--input', '--in', '--dir', '--cases'].includes(a)) args.sample = takeValue(a, i++)
    else if (a.startsWith('--sample=')) args.sample = a.slice('--sample='.length)
    else if (a === '--report-only') args.reportOnly = true
    else if (a.startsWith('-')) throw new Error(`未知参数：${a}`)
    else if (!args.sample) args.sample = a
    else throw new Error(`多余的参数：${a}`)
  }
  if (args.help) return args
  if (!args.out) throw new Error('缺少 --out <输出DIR>')
  args.sample = args.sample || process.env.STYLEWX_COMPAT_SAMPLE || process.env.COMPAT_SAMPLE_DIR
  if (!args.sample) throw new Error('缺少样刊目录：请传 --sample <样刊DIR>（或第一个位置参数 / STYLEWX_COMPAT_SAMPLE）')
  return args
}

const HELP = `用法：node scripts/compat/browser/check.mjs --sample <样刊DIR> --out <输出DIR> [--report-only]

  --sample DIR    含 manifest.json 的样刊目录（也可用位置参数或 STYLEWX_COMPAT_SAMPLE）
  --out DIR       输出目录：browser.json / matrix.html / shots/
  --report-only   即使有 fail 用例也返回 0（默认任一用例 fail 退出码 1）
  --help          显示本帮助

样刊 manifest.json 约定：
  { "version": 1, "cases": [{ "id", "component", "title", "html", "staticStatus" }] }
  html 为相对样刊目录的 HTML 路径；staticStatus ∈ pass / warn / fail / untested。
`

function fail(message) {
  throw new Error(message)
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100
}

function safeCaseDir(index, id) {
  const clean = String(id).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 48) || 'case'
  return `${String(index + 1).padStart(2, '0')}-${clean}`
}

function loadManifest(sampleDir) {
  if (!existsSync(sampleDir)) fail(`样刊目录不存在：${sampleDir}`)
  const manifestPath = join(sampleDir, 'manifest.json')
  if (!existsSync(manifestPath)) fail(`样刊缺少 manifest.json：${manifestPath}`)
  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    fail(`manifest.json 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`)
  }
  if (!manifest || typeof manifest !== 'object') fail('manifest.json 顶层必须是对象')
  if (manifest.version !== 1) fail(`manifest.version 必须为 1，实际为 ${JSON.stringify(manifest.version)}`)
  if (!Array.isArray(manifest.cases) || manifest.cases.length === 0) fail('manifest.cases 必须是非空数组')
  const seen = new Set()
  const realSample = realpathSync(sampleDir)
  const cases = manifest.cases.map((entry, index) => {
    if (!entry || typeof entry !== 'object') fail(`manifest.cases[${index}] 必须是对象`)
    for (const key of ['id', 'component', 'title', 'html', 'staticStatus']) {
      if (typeof entry[key] !== 'string' || entry[key].trim() === '') {
        fail(`manifest.cases[${index}].${key} 必须是非空字符串`)
      }
    }
    if (seen.has(entry.id)) fail(`manifest.cases 中 id 重复：${entry.id}`)
    seen.add(entry.id)
    if (!VALID_STATIC.has(entry.staticStatus)) {
      fail(`用例 ${entry.id} 的 staticStatus 非法：${entry.staticStatus}（只允许 pass / warn / fail / untested）`)
    }
    if (isAbsolute(entry.html) || /^[A-Za-z]:/.test(entry.html)) {
      fail(`用例 ${entry.id} 的 html 必须是相对样刊目录的路径：${entry.html}`)
    }
    const htmlAbs = resolve(sampleDir, entry.html)
    const rel = relative(sampleDir, htmlAbs)
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
      fail(`用例 ${entry.id} 的 html 逃出了样刊目录：${entry.html}`)
    }
    if (!existsSync(htmlAbs)) fail(`用例 ${entry.id} 的 HTML 文件不存在：${htmlAbs}`)
    const realHtml = realpathSync(htmlAbs)
    const realRel = relative(realSample, realHtml)
    if (!realRel || realRel.startsWith('..') || isAbsolute(realRel)) {
      fail(`用例 ${entry.id} 的 HTML 真实路径逃出了样刊目录：${entry.html}`)
    }
    const sourceText = readFileSync(htmlAbs, 'utf8')
    const sourceHasNonAscii = /[^\x00-\x7F]/.test(sourceText)
    return { ...entry, index, htmlAbs, sourceHasNonAscii }
  })
  return { manifest, cases, manifestPath }
}

function playwrightVersion() {
  const pkgPath = join(REPO_ROOT, 'node_modules', 'playwright', 'package.json')
  if (!existsSync(pkgPath)) fail(`找不到 playwright：${pkgPath}`)
  return JSON.parse(readFileSync(pkgPath, 'utf8')).version
}

async function launchBrowser(engine) {
  const type = engine === 'chromium' ? chromium : webkit
  try {
    const browser = await type.launch({ headless: true })
    return { engine, browser, version: browser.version(), executablePath: type.executablePath() }
  } catch (error) {
    fail(
      `无法启动 Playwright ${engine}：${error instanceof Error ? error.message : String(error)}。` +
        '请运行 pnpm exec playwright install chromium webkit 安装匹配浏览器。',
    )
  }
}

/**
 * 在页面里等待图片与字体就绪并采集全部可测指标。
 * 注意：这个函数会被序列化到浏览器上下文执行，不能引用外层变量。
 */
async function collectMetricsInPage() {
  const round = (n) => Math.round(Number(n) * 100) / 100
  const vw = window.innerWidth
  const vh = window.innerHeight
  const docEl = document.documentElement
  const body = document.body

  const domPathOf = (el) => {
    const parts = []
    let p = el
    let depth = 0
    while (p && p.nodeType === 1 && p !== body && p !== docEl && depth < 8) {
      let idx = 1
      let sib = p
      while ((sib = sib.previousElementSibling)) {
        if (sib.tagName === p.tagName) idx += 1
      }
      parts.unshift(`${p.tagName.toLowerCase()}:nth-of-type(${idx})`)
      p = p.parentElement
      depth += 1
    }
    return 'body>' + parts.join('>')
  }

  const describe = (el) => {
    const tag = el.tagName ? el.tagName.toLowerCase() : 'unknown'
    const id = el.id ? `#${el.id}` : ''
    let cls = ''
    if (typeof el.className === 'string' && el.className.trim()) {
      cls = '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
    }
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 36)
    return {
      selector: tag + id + cls,
      domPath: domPathOf(el),
      tag,
      id: el.id || null,
      className: typeof el.className === 'string' ? el.className : '',
      text,
    }
  }

  const rectOf = (el) => {
    const r = el.getBoundingClientRect()
    return {
      left: round(r.left + window.scrollX),
      top: round(r.top + window.scrollY),
      right: round(r.right + window.scrollX),
      bottom: round(r.bottom + window.scrollY),
      width: round(r.width),
      height: round(r.height),
    }
  }

  const isVisible = (el) => {
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false
    if (parseFloat(cs.opacity) === 0) return false
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0
  }

  const allElements = Array.from(document.body ? document.body.querySelectorAll('*') : [])

  const shortUrl = (u) => {
    const s = String(u ?? '')
    if (s.startsWith('data:')) return `${s.slice(0, 48)}…(len=${s.length})`
    return s
  }
  const resolveUrl = (raw) => {
    try {
      return new URL(raw, document.baseURI).href
    } catch {
      return raw
    }
  }
  const isPlaceholderHostname = (host) => /(?:^|\.)example\.(?:com|org|net)$/i.test(host)
  const classifyUrl = (raw) => {
    const resolved = resolveUrl(raw)
    let host = ''
    let protocol = ''
    try {
      const u = new URL(resolved)
      host = u.hostname
      protocol = u.protocol
    } catch {
      protocol = ''
    }
    const urlKind =
      protocol === 'data:' ? 'data-uri' : protocol === 'file:' ? 'local-file' : protocol === 'http:' || protocol === 'https:' ? 'external' : 'other'
    return { resolved, urlKind, host, placeholderHost: urlKind === 'external' && isPlaceholderHostname(host) }
  }
  const probeCache = new Map()
  const probeResource = (resolvedUrl) => {
    if (!probeCache.has(resolvedUrl)) {
      probeCache.set(
        resolvedUrl,
        new Promise((resolve) => {
          const probe = new Image()
          let done = false
          const finish = (loaded, reason) => {
            if (done) return
            done = true
            resolve({ loaded, reason })
          }
          probe.onload = () =>
            finish(probe.naturalWidth > 0 && probe.naturalHeight > 0, probe.naturalWidth > 0 ? 'loaded' : 'zero-sized')
          probe.onerror = () => finish(false, 'error')
          setTimeout(() => finish(false, 'timeout'), 2500)
          probe.src = resolvedUrl
        }),
      )
    }
    return probeCache.get(resolvedUrl)
  }

  // ---- 横向滚动容器（预期横滑）与滚动交互 ----
  const scrollers = []
  const scrollerEls = new Set()
  for (const el of allElements) {
    const cs = getComputedStyle(el)
    if (cs.overflowX !== 'auto' && cs.overflowX !== 'scroll') continue
    const clientWidth = el.clientWidth
    const scrollWidth = el.scrollWidth
    const maxScrollLeft = Math.max(0, scrollWidth - clientWidth)
    const initiallyScrollable = maxScrollLeft > 1
    if (initiallyScrollable) scrollerEls.add(el)
    const initialScrollLeft = el.scrollLeft
    let afterMax = initialScrollLeft
    if (initiallyScrollable) {
      el.scrollLeft = maxScrollLeft
      afterMax = el.scrollLeft
      el.scrollLeft = initialScrollLeft
    }
    const lastChild = el.lastElementChild
    scrollers.push({
      ...describe(el),
      rect: rectOf(el),
      overflowX: cs.overflowX,
      overflowY: cs.overflowY,
      clientWidth,
      scrollWidth,
      maxScrollLeft: round(maxScrollLeft),
      initiallyScrollable,
      scrollLeftAfterSetMax: round(afterMax),
      reachedMax: initiallyScrollable ? Math.abs(afterMax - maxScrollLeft) <= 1.5 : false,
      restoredScrollLeft: round(el.scrollLeft),
      childCount: el.children.length,
      lastChildRect: lastChild ? rectOf(lastChild) : null,
      classification: initiallyScrollable ? 'expected-hscroll' : 'overflow-container-not-scrollable',
      touchAction: cs.touchAction,
      overscrollBehaviorX: cs.overscrollBehaviorX,
      scrollBehavior: cs.scrollBehavior,
    })
  }

  const inScroller = (el) => {
    let p = el.parentElement
    while (p && p !== docEl) {
      if (scrollerEls.has(p)) return true
      p = p.parentElement
    }
    return false
  }

  // ---- 页面级溢出 ----
  const docScrollWidth = Math.max(docEl.scrollWidth, body ? body.scrollWidth : 0)
  const docScrollHeight = Math.max(docEl.scrollHeight, body ? body.scrollHeight : 0)
  const pageHorizontalOverflow = round(Math.max(0, docScrollWidth - vw))
  const pageVerticalOverflow = round(Math.max(0, docScrollHeight - vh))

  const negativeMarginChain = (el) => {
    const chain = []
    let p = el
    for (let depth = 0; p && p !== body && p !== docEl && depth < 5; depth++, p = p.parentElement) {
      const cs = getComputedStyle(p)
      const ml = parseFloat(cs.marginLeft) || 0
      const mr = parseFloat(cs.marginRight) || 0
      if (ml < -0.5 || mr < -0.5) chain.push({ selector: describe(p).selector, marginLeft: round(ml), marginRight: round(mr) })
    }
    return chain
  }

  // 盒子级越界（元素自身矩形越过视口）
  const rawBoxOffenders = []
  for (const el of allElements) {
    if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue
    if (!isVisible(el)) continue
    if (inScroller(el)) continue
    const rect = rectOf(el)
    const overRight = Math.max(0, rect.right - vw)
    const overLeft = Math.max(0, -rect.left)
    if (overRight <= 1 && overLeft <= 1) continue
    const negChain = negativeMarginChain(el)
    const bleedLike =
      negChain.length > 0 &&
      negChain.some((m) => m.marginLeft < -0.5 && m.marginRight < -0.5) &&
      overRight <= 64 &&
      overLeft <= 64
    const transform = getComputedStyle(el).transform
    const hasNonIdentityTransform = (() => {
      if (!transform || transform === 'none') return false
      const m2 = /^matrix\(([^)]+)\)$/.exec(transform)
      if (m2) {
        const v = m2[1].split(',').map(Number)
        return !(v[0] === 1 && v[1] === 0 && v[2] === 0 && v[3] === 1)
      }
      const m3 = /^matrix3d\(([^)]+)\)$/.exec(transform)
      if (m3) {
        const v = m3[1].split(',').map(Number)
        const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
        return !identity.every((n, i) => v[i] === n)
      }
      return true
    })()
    const transformOverflowSmall =
      hasNonIdentityTransform && overRight <= 8 && overLeft <= 8 && Math.abs(overRight - overLeft) <= 4
    rawBoxOffenders.push({
      el,
      item: {
        ...describe(el),
        kind: 'box-overflow',
        rect,
        overflowPx: { left: round(overLeft), right: round(overRight) },
        transform,
        classification: bleedLike
          ? 'expected-bleed-local-preview'
          : transformOverflowSmall
            ? 'transform-overflow-small'
            : 'unexpected-overflow',
        negativeMarginChain: negChain,
      },
    })
  }
  const boxOffenderEls = new Set(rawBoxOffenders.map((x) => x.el))
  const hasOffenderAncestor = (el) => {
    let p = el.parentElement
    while (p && p !== body && p !== docEl) {
      if (boxOffenderEls.has(p)) return true
      p = p.parentElement
    }
    return false
  }
  const topBoxOffenders = rawBoxOffenders.filter((x) => !hasOffenderAncestor(x.el)).map((x) => x.item)

  // 文本级越界（overflow 可见的块自身矩形没越界，但内部文本 scrollWidth 超出盒子）
  const rawContentOffenders = []
  for (const el of allElements) {
    if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue
    if (!isVisible(el)) continue
    if (inScroller(el)) continue
    const cs = getComputedStyle(el)
    if (cs.overflowX !== 'visible') continue
    const ownText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent || '').trim().length > 0)
    if (!ownText) continue
    const contentOver = el.scrollWidth - el.clientWidth
    if (contentOver <= 1) continue
    const rect = rectOf(el)
    const contentRight = rect.left + el.scrollWidth
    const overRight = Math.max(0, contentRight - vw)
    const overLeft = Math.max(0, -rect.left)
    if (overRight <= 1 && overLeft <= 1) continue
    rawContentOffenders.push({
      el,
      item: {
        ...describe(el),
        kind: 'text-content-overflow',
        rect,
        contentOverflowX: contentOver,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        overflowPx: { left: round(overLeft), right: round(overRight) },
        overflowX: cs.overflowX,
        classification: 'unexpected-overflow',
      },
    })
  }
  const topOffenders = [...topBoxOffenders, ...rawContentOffenders.map((x) => x.item)]
  topOffenders.sort((a, b) => {
    const da = a.overflowPx.left + a.overflowPx.right
    const db = b.overflowPx.left + b.overflowPx.right
    return db - da
  })
  const unexpectedOverflow = topOffenders.filter((x) => x.classification === 'unexpected-overflow')
  const expectedBleed = topOffenders.filter((x) => x.classification === 'expected-bleed-local-preview')
  const transformOverflow = topOffenders.filter((x) => x.classification === 'transform-overflow-small')

  // ---- 裁切（overflow hidden / clip 且内容超出盒子）----
  const clipping = []
  for (const el of allElements) {
    if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue
    if (!isVisible(el)) continue
    const cs = getComputedStyle(el)
    if (cs.display === 'inline') continue
    const clipX = cs.overflowX === 'hidden' || cs.overflowX === 'clip'
    const clipY = cs.overflowY === 'hidden' || cs.overflowY === 'clip'
    if (!clipX && !clipY) continue
    const overX = clipX ? Math.max(0, el.scrollWidth - el.clientWidth) : 0
    const overY = clipY ? Math.max(0, el.scrollHeight - el.clientHeight) : 0
    if (overX <= 1 && overY <= 1) continue
    const insideScroller = inScroller(el) || scrollerEls.has(el)
    const directText = Array.from(el.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => (n.textContent || '').trim())
      .join('')
    const hasText = directText.length > 0 || (el.children.length === 0 && (el.textContent || '').trim().length > 0)
    const containsImage = Boolean(el.querySelector && el.querySelector('img'))
    clipping.push({
      ...describe(el),
      rect: rectOf(el),
      overflowPx: { x: round(overX), y: round(overY) },
      overflowX: cs.overflowX,
      overflowY: cs.overflowY,
      hasText,
      containsImage,
      classification: insideScroller ? 'expected-hscroll-track-clip' : hasText ? 'text-clipped' : 'clipped-container',
    })
  }

  // ---- CSS 背景图 / SVG 资源（含 href）----
  const rawResources = []
  let gradientBackgroundCount = 0
  for (const el of allElements) {
    const cs = getComputedStyle(el)
    const bg = cs.backgroundImage
    if (!bg || bg === 'none') continue
    if (/gradient\(/i.test(bg)) gradientBackgroundCount += 1
    const re = /url\(\s*(['"]?)(.*?)\1\s*\)/g
    let m
    while ((m = re.exec(bg)) !== null) {
      const raw = m[2]
      if (!raw) continue
      const info = classifyUrl(raw)
      rawResources.push({
        kind: 'css-background',
        ...describe(el),
        url: shortUrl(raw),
        urlKind: info.urlKind,
        host: info.host,
        placeholderHost: info.placeholderHost,
        _resolved: info.resolved,
      })
    }
  }
  for (const el of Array.from(document.querySelectorAll('svg image'))) {
    const raw =
      el.getAttribute('href') ||
      el.getAttribute('xlink:href') ||
      el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
      ''
    if (!raw) continue
    const info = classifyUrl(raw)
    const owner = el.closest('svg')
    rawResources.push({
      kind: 'svg-image',
      ...describe(el),
      ownerSvg: owner ? describe(owner) : null,
      url: shortUrl(raw),
      urlKind: info.urlKind,
      host: info.host,
      placeholderHost: info.placeholderHost,
      _resolved: info.resolved,
    })
  }
  for (const el of Array.from(document.querySelectorAll('svg use'))) {
    const raw =
      el.getAttribute('href') ||
      el.getAttribute('xlink:href') ||
      el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
      ''
    if (!raw) continue
    const info = classifyUrl(raw)
    rawResources.push({
      kind: 'svg-use',
      ...describe(el),
      url: shortUrl(raw),
      urlKind: info.urlKind,
      host: info.host,
      placeholderHost: info.placeholderHost,
      _resolved: info.resolved,
    })
  }
  const resourceTargets = [...new Set(rawResources.map((r) => r._resolved))]
  if (resourceTargets.length > 0) await Promise.all(resourceTargets.map((u) => probeResource(u)))
  const resources = []
  for (const rawResource of rawResources) {
    const { _resolved, ...rest } = rawResource
    const probe = await probeCache.get(_resolved)
    const loaded = Boolean(probe?.loaded)
    const classification = loaded
      ? rest.placeholderHost
        ? 'placeholder-external-loaded'
        : 'ok'
      : rest.placeholderHost
        ? 'placeholder-external-unloaded'
        : 'broken'
    resources.push({ ...rest, loaded, probeReason: probe?.reason ?? 'unknown', classification })
  }

  const svgEls = Array.from(document.querySelectorAll('svg'))
  const svgElements = svgEls.map((el) => {
    const rect = rectOf(el)
    const cs = getComputedStyle(el)
    const visible = cs.display !== 'none' && cs.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
    return {
      ...describe(el),
      rect,
      visible,
      zeroSized: !(rect.width > 0 && rect.height > 0),
      animated: Boolean(el.querySelector('animate, animateTransform, animateMotion, set')),
      imageCount: el.querySelectorAll('image').length,
      useCount: el.querySelectorAll('use').length,
    }
  })
  const svg = {
    total: svgElements.length,
    visible: svgElements.filter((s) => s.visible).length,
    hidden: svgElements.filter((s) => !s.visible).length,
    zeroSized: svgElements.filter((s) => s.zeroSized).length,
    animated: svgElements.filter((s) => s.animated).length,
    withImage: svgElements.filter((s) => s.imageCount > 0).length,
    withUse: svgElements.filter((s) => s.useCount > 0).length,
    elements: svgElements.slice(0, 20),
  }

  const mermaidRoots = Array.from(
    new Set(Array.from(document.querySelectorAll('[data-swx-mermaid], [data-swx="mermaid"]'))),
  )
  const mermaidEntries = mermaidRoots.map((el) => {
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 140)
    const placeholderText = /正在渲染\s*Mermaid/.test(text)
    const hasDiagram = Boolean(el.querySelector('img[src], svg'))
    const unrendered = placeholderText || !hasDiagram
    return { ...describe(el), text, placeholderText, hasDiagram, unrendered }
  })
  const mermaid = {
    total: mermaidEntries.length,
    rendered: mermaidEntries.filter((e) => !e.unrendered).length,
    unrendered: mermaidEntries.filter((e) => e.unrendered),
  }

  const platformWidgets = []
  for (const [type, selector] of [
    ['search', '[data-swx-search]'],
    ['music', '[data-swx-music]'],
    ['video', '[data-swx-video]'],
  ]) {
    for (const el of Array.from(document.querySelectorAll(selector))) {
      platformWidgets.push({
        type,
        ...describe(el),
        hasInlineSvg: Boolean(el.querySelector('svg')),
        note: '静态预览占位，真实平台组件由发布/编辑器通道注入，浏览器层无法验证',
      })
    }
  }

  // ---- 图片 ----
  const images = Array.from(document.images).map((img) => {
    const rect = rectOf(img)
    const cs = getComputedStyle(img)
    const src = img.getAttribute('src') || ''
    const urlInfo = classifyUrl(src)
    const naturalWidth = img.naturalWidth
    const naturalHeight = img.naturalHeight
    const loaded = img.complete && naturalWidth > 0 && naturalHeight > 0
    const naturalRatio = naturalWidth > 0 && naturalHeight > 0 ? naturalWidth / naturalHeight : null
    const renderedRatio = rect.width > 0 && rect.height > 0 ? rect.width / rect.height : null
    const ratioDiff = naturalRatio && renderedRatio ? Math.abs(renderedRatio - naturalRatio) / naturalRatio : null
    const objectFit = cs.objectFit
    const intentionallyCropped = Boolean(objectFit === 'cover' && ratioDiff !== null && ratioDiff > 0.03)
    const distorted = Boolean(loaded && objectFit === 'fill' && ratioDiff !== null && ratioDiff > 0.03)
    const zeroSized = Boolean(loaded && (rect.width < 1 || rect.height < 1))
    let classification = 'ok'
    if (!loaded) classification = urlInfo.placeholderHost ? 'placeholder-external-unloaded' : 'broken'
    else if (distorted) classification = 'distorted'
    else if (zeroSized) classification = 'zero-sized'
    else if (urlInfo.placeholderHost) classification = 'placeholder-external-loaded'
    return {
      src: shortUrl(src),
      alt: img.getAttribute('alt') || '',
      urlKind: urlInfo.urlKind,
      host: urlInfo.host,
      placeholderHost: urlInfo.placeholderHost,
      complete: img.complete,
      loaded,
      naturalWidth,
      naturalHeight,
      rect,
      renderedWidth: rect.width,
      renderedHeight: rect.height,
      objectFit,
      ratioDiff: ratioDiff === null ? null : round(ratioDiff),
      distorted,
      intentionallyCropped,
      zeroSized,
      insideScroller: inScroller(img),
      overflowViewport: rect.right > vw + 1 || rect.left < -1,
      classification,
    }
  })

  // ---- 页面纵向滚动 ----
  const initialY = window.scrollY
  window.scrollTo(0, docScrollHeight)
  const scrolledY = window.scrollY
  window.scrollTo(0, initialY)
  const pageScroll = {
    innerHeight: vh,
    scrollHeight: docScrollHeight,
    maxScrollTop: round(Math.max(0, docScrollHeight - vh)),
    scrollYAfterScrollToBottom: round(scrolledY),
    pageScrollable: docScrollHeight - vh > 1,
    reachedBottom: docScrollHeight - vh <= 1 ? true : Math.abs(scrolledY - (docScrollHeight - vh)) <= 2,
    restoredScrollY: round(window.scrollY),
  }

  return {
    viewport: { width: vw, height: vh, devicePixelRatio: window.devicePixelRatio },
    document: {
      clientWidth: docEl.clientWidth,
      clientHeight: docEl.clientHeight,
      scrollWidth: docScrollWidth,
      scrollHeight: docScrollHeight,
      bodyScrollWidth: body ? body.scrollWidth : null,
      characterSet: document.characterSet,
      compatMode: document.compatMode,
      doctype: Boolean(document.doctype),
      title: document.title,
      url: location.href,
    },
    overflow: {
      pageHorizontalOverflow,
      pageVerticalOverflow,
      unexpectedElements: unexpectedOverflow.slice(0, 20),
      expectedBleedElements: expectedBleed.slice(0, 10),
      transformOverflowElements: transformOverflow.slice(0, 10),
      unexpectedCount: unexpectedOverflow.length,
      expectedBleedCount: expectedBleed.length,
      transformOverflowCount: transformOverflow.length,
    },
    clipping,
    images,
    resources,
    cssBackgrounds: {
      gradients: gradientBackgroundCount,
      urlCount: resources.filter((r) => r.kind === 'css-background').length,
      entries: resources.filter((r) => r.kind === 'css-background'),
    },
    svgImages: resources.filter((r) => r.kind === 'svg-image'),
    svg,
    mermaid,
    platformWidgets,
    scrollers,
    pageScroll,
  }
}

async function waitForReady(page) {
  return page.evaluate(async () => {
    const images = Array.from(document.images)
    const settled = await Promise.all(
      images.map((img) => {
        if (img.complete) return true
        return new Promise((resolve) => {
          let done = false
          const finish = (ok) => {
            if (done) return
            done = true
            resolve(ok)
          }
          img.addEventListener('load', () => finish(true), { once: true })
          img.addEventListener('error', () => finish(true), { once: true })
          setTimeout(() => finish(false), 5000)
        })
      }),
    )
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 2000))])
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return { imagesSettled: settled.every(Boolean), imageCount: images.length }
  })
}

function pngSize(path) {
  const fd = openSync(path, 'r')
  try {
    const buf = Buffer.alloc(24)
    readSync(fd, buf, 0, 24, 0)
    if (buf.slice(1, 4).toString('ascii') !== 'PNG') return null
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  } finally {
    closeSync(fd)
  }
}

function evaluateProfile(metrics, errors, profile, screenshot, sourceInfo = {}) {
  const issues = []
  const res = { status: 'pass', issues }
  const mark = (severity, code, message, detail) => {
    if (STATUS_RANK[severity] > STATUS_RANK[res.status]) res.status = severity
    issues.push({ severity, code, category: CODE_CATEGORY[code] ?? 'other', message, detail })
  }

  const overflow = metrics.overflow
  if (errors.imageWaitTimeout) {
    mark('warn', 'images_wait_timeout', '图片在 5 秒内没有全部结束加载，后续指标可能受未完成图片影响。')
  }
  if (errors.pageErrors.length > 0) {
    mark('fail', 'page_error', '页面抛出未捕获脚本错误。', errors.pageErrors)
  }
  const charset = metrics.document?.characterSet
  if (sourceInfo.sourceHasNonAscii && charset && charset.toLowerCase() !== 'utf-8') {
    mark(
      'fail',
      'charset_mojibake',
      `原始 HTML 含非 ASCII 文本，但浏览器按 ${charset} 解码（期望 UTF-8），中文会显示成乱码；未修改原始 HTML，按真实渲染记录。`,
      { characterSet: charset, compatMode: metrics.document?.compatMode ?? null, doctype: metrics.document?.doctype ?? null },
    )
  }

  if (overflow.pageHorizontalOverflow > 1) {
    if (overflow.unexpectedCount > 0) {
      mark(
        'fail',
        'page_horizontal_overflow',
        `页面出现非预期横向溢出 ${overflow.pageHorizontalOverflow}px（无滚动容器收纳），可能被读者端裁切或出现整页横晃。`,
        overflow.unexpectedElements.slice(0, 5),
      )
    } else if (overflow.expectedBleedCount > 0 || overflow.transformOverflowCount > 0) {
      const parts = []
      if (overflow.expectedBleedCount > 0) parts.push(`${overflow.expectedBleedCount} 个负边距出血块（本地预览抵消读者端 chrome）`)
      if (overflow.transformOverflowCount > 0) parts.push(`${overflow.transformOverflowCount} 个轻微变换溢出块（skew/rotate，≤8px）`)
      mark(
        'warn',
        'page_horizontal_overflow_expected_bleed',
        `页面横向多出 ${overflow.pageHorizontalOverflow}px，来自${parts.join('、')}，记录不判异常。`,
        [...overflow.expectedBleedElements, ...(overflow.transformOverflowElements ?? [])].slice(0, 5),
      )
    } else {
      mark(
        'fail',
        'page_horizontal_overflow_unattributed',
        `页面横向多出 ${overflow.pageHorizontalOverflow}px，但未定位到具体越界元素（可能来自伪元素/变换）。`,
      )
    }
  }

  // 预期横滑：明确 overflow-x:auto/scroll 容器可滚动，属设计预期；滚不到底才是问题。
  const hscroll = metrics.scrollers.filter((s) => s.initiallyScrollable)
  for (const sc of hscroll) {
    if (!sc.reachedMax) {
      mark(
        'fail',
        'hscroll_cannot_reach_end',
        `预期横滑容器无法滚到最右（max=${sc.maxScrollLeft}px，实际=${sc.scrollLeftAfterSetMax}px）。`,
        sc,
      )
    }
  }
  const brokenImages = metrics.images.filter((i) => !i.loaded && !i.placeholderHost)
  if (brokenImages.length > 0) {
    mark(
      'fail',
      'broken_image',
      `${brokenImages.length} 张非同域占位图片未成功加载（naturalWidth=0 或未 complete）。`,
      brokenImages.map((i) => ({ src: i.src, host: i.host, alt: i.alt, complete: i.complete, rect: i.rect })),
    )
  }
  const resources = metrics.resources ?? []
  const brokenResources = resources.filter((r) => !r.loaded && !r.placeholderHost)
  if (brokenResources.length > 0) {
    mark(
      'fail',
      'broken_resource',
      `${brokenResources.length} 个 CSS 背景 / SVG 资源未成功加载。`,
      brokenResources.map((r) => ({ kind: r.kind, url: r.url, host: r.host, probeReason: r.probeReason, selector: r.selector })),
    )
  }
  const placeholderImages = metrics.images.filter((i) => !i.loaded && i.placeholderHost)
  const placeholderResources = resources.filter((r) => !r.loaded && r.placeholderHost)
  const placeholderEntries = [
    ...placeholderImages.map((i) => ({ kind: 'img', url: i.src, host: i.host, selector: 'img', domPath: null })),
    ...placeholderResources.map((r) => ({ kind: r.kind, url: r.url, host: r.host, selector: r.selector, domPath: r.domPath })),
  ]
  if (placeholderEntries.length > 0) {
    mark(
      'warn',
      'placeholder_external_unloaded',
      `${placeholderEntries.length} 个示例占位外链（example.com/org/net）未加载；未替换原始 HTML，不判通过，记为占位外链未验。`,
      placeholderEntries,
    )
  }
  const unrenderedMermaid = metrics.mermaid?.unrendered ?? []
  if (unrenderedMermaid.length > 0) {
    mark(
      'warn',
      'mermaid_unrendered',
      `${unrenderedMermaid.length} 处 Mermaid 仍是静态占位符（未出图），浏览器里只显示占位文案，不能算渲染通过。`,
      unrenderedMermaid.map((m) => ({ selector: m.selector, domPath: m.domPath, text: m.text })),
    )
  }
  const platformWidgets = metrics.platformWidgets ?? []
  if (platformWidgets.length > 0) {
    mark(
      'warn',
      'platform_widget_placeholder',
      `${platformWidgets.length} 处平台组件（搜索/音乐/视频）是静态预览占位，真实微信标签由发布或编辑器注入，浏览器层未验证。`,
      platformWidgets.map((w) => ({ type: w.type, selector: w.selector, domPath: w.domPath, text: w.text })),
    )
  }
  const distorted = metrics.images.filter((i) => i.distorted)
  if (distorted.length > 0) {
    mark(
      'warn',
      'image_distortion',
      `${distorted.length} 张图片被拉伸变形（object-fit:fill 且渲染宽高比与原图差异 > 3%）。`,
      distorted.map((i) => ({
        src: i.src,
        ratioDiff: i.ratioDiff,
        naturalWidth: i.naturalWidth,
        naturalHeight: i.naturalHeight,
        rect: i.rect,
      })),
    )
  }
  const zeroSized = metrics.images.filter((i) => i.zeroSized)
  if (zeroSized.length > 0) {
    mark(
      'warn',
      'image_zero_size',
      `${zeroSized.length} 张已加载图片渲染尺寸为 0。`,
      zeroSized.map((i) => ({ src: i.src, alt: i.alt, rect: i.rect })),
    )
  }
  const offscreenImages = metrics.images.filter((i) => i.overflowViewport && !i.insideScroller)
  if (offscreenImages.length > 0) {
    mark(
      'warn',
      'image_overflow_viewport',
      `${offscreenImages.length} 张图片横向越出视口且不在横滑容器内。`,
      offscreenImages.map((i) => ({ src: i.src, rect: i.rect })),
    )
  }

  const textClipped = metrics.clipping.filter((c) => c.classification === 'text-clipped')
  if (textClipped.length > 0) {
    mark(
      'fail',
      'text_clipped',
      `${textClipped.length} 处文本被 overflow hidden/clip 裁掉（内容超出盒子）。`,
      textClipped.slice(0, 10),
    )
  }
  const suspiciousClip = metrics.clipping.filter((c) => c.classification === 'clipped-container')
  if (suspiciousClip.length > 0) {
    mark(
      'warn',
      'content_clipped',
      `${suspiciousClip.length} 处非文本内容被 overflow hidden/clip 裁切，需人工判断是否预期。`,
      suspiciousClip.slice(0, 10),
    )
  }

  if (errors.failedRequests.length > 0) {
    mark('warn', 'request_failed', `${errors.failedRequests.length} 个资源请求失败。`, errors.failedRequests.slice(0, 10))
  }
  if (errors.consoleErrors.length > 0) {
    mark('warn', 'console_error', `${errors.consoleErrors.length} 条 console.error 输出。`, errors.consoleErrors.slice(0, 10))
  }
  if (!metrics.pageScroll.reachedBottom) {
    mark(
      'warn',
      'page_scroll_not_reaching_bottom',
      `页面纵向滚动未到达底部（期望 ${metrics.pageScroll.maxScrollTop}px，实际 ${metrics.pageScroll.scrollYAfterScrollToBottom}px）。`,
    )
  }
  if (screenshot?.captureMode === 'viewport-fallback-max-dimension') {
    mark(
      'warn',
      'screenshot_truncated',
      `整页高度 ${screenshot.declaredPageHeight}px 超出浏览器单图 32767px 上限；原始截图降级为视口原图（未修改页面），完整布局指标仍已采集。`,
      { declaredPageHeight: screenshot.declaredPageHeight, width: screenshot.width, height: screenshot.height },
    )
  }
  if (!screenshot && !metrics.loadError) {
    mark('fail', 'screenshot_failed', `未产出截图：${metrics.captureError ?? '未知原因'}`)
  }

  return {
    profile: {
      id: profile.id,
      engine: profile.engine,
      label: profile.label,
      width: profile.width,
      height: profile.height,
      deviceScaleFactor: 1,
    },
    status: res.status,
    issues,
    screenshot,
    metrics,
    domErrors: errors,
  }
}

function renderMatrix(payload) {
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  const statusLabel = { pass: '通过', warn: '注意', fail: '失败', untested: '未验' }
  const badge = (s) => `<span class="badge ${esc(s)}">${esc(statusLabel[s] ?? s)}</span>`
  const profileIds = payload.profiles.map((p) => p.id)

  const summaryRow = payload.cases
    .map((c) => {
      const cells = profileIds
        .map((pid) => {
          const p = c.profiles[pid]
          if (!p) return `<td>${badge('untested')}</td>`
          return `<td>${badge(p.status)}<div class="small">${esc(pid)}</div></td>`
        })
        .join('')
      return `<tr>
        <td><code>${esc(c.id)}</code><div class="small">${esc(c.title)}</div></td>
        <td>${esc(c.component)}</td>
        <td>${badge(c.staticStatus)}</td>
        ${cells}
        <td>${badge(c.status)}</td>
        <td>${badge('untested')}</td>
      </tr>`
    })
    .join('\n')

  const details = payload.cases
    .map((c) => {
      const cards = profileIds
        .map((pid) => {
          const p = c.profiles[pid]
          if (!p) return ''
          const m = p.metrics || {}
          const img = p.screenshot
            ? `<a href="${esc(p.screenshot.relativePath)}" target="_blank" rel="noopener"><img class="shot" src="${esc(p.screenshot.relativePath)}" alt="${esc(c.id)} ${esc(pid)} 原始截图"></a>
               <div class="small"><a href="${esc(p.screenshot.relativePath)}" target="_blank" rel="noopener">原图</a>：${esc(p.screenshot.relativePath)}${p.screenshot.width ? `（${p.screenshot.width}×${p.screenshot.height}）` : ''}${p.screenshot.captureMode ? ` · ${esc(p.screenshot.captureNote ?? p.screenshot.captureMode)}` : ''}</div>`
            : `<div class="small">无截图（加载失败或未产出）</div>`
          const ov = m.overflow || {}
          const imgs = m.images || []
          const broken = imgs.filter((i) => !i.loaded && !i.placeholderHost).length
          const placeholderImgs = imgs.filter((i) => !i.loaded && i.placeholderHost).length
          const distorted = imgs.filter((i) => i.distorted).length
          const resources = m.resources || []
          const brokenRes = resources.filter((r) => !r.loaded && !r.placeholderHost).length
          const placeholderRes = resources.filter((r) => !r.loaded && r.placeholderHost).length
          const scrollers = m.scrollers || []
          const hscroll = scrollers.filter((s) => s.initiallyScrollable)
          const issues = p.issues || []
          const issueHtml = issues.length
            ? `<ul>${issues.map((it) => `<li>${badge(it.severity)} <b>${esc(it.code)}</b>${it.category ? ` <span class="small">[${esc(it.category)}]</span>` : ''}：${esc(it.message)}</li>`).join('')}</ul>`
            : '<div class="small">无问题</div>'
          return `<div class="card">
            <h3>${esc(p.profile.label)} ${badge(p.status)}</h3>
            ${img}
            <dl>
              <dt>视口</dt><dd>${esc(m.viewport?.width)}×${esc(m.viewport?.height)} @${esc(m.viewport?.devicePixelRatio)}（文档 ${esc(m.document?.scrollWidth)}×${esc(m.document?.scrollHeight)}，${esc(m.document?.compatMode ?? '—')} / ${esc(m.document?.characterSet ?? '—')}）</dd>
              <dt>横向溢出</dt><dd>${esc(ov.pageHorizontalOverflow ?? '—')}px（异常越界 ${esc(ov.unexpectedCount ?? 0)}，预期出血 ${esc(ov.expectedBleedCount ?? 0)}，轻微变换溢出 ${esc(ov.transformOverflowCount ?? 0)}）</dd>
              <dt>裁切</dt><dd>${esc((m.clipping || []).length)} 处（文本 ${esc((m.clipping || []).filter((x) => x.classification === 'text-clipped').length)}）</dd>
              <dt>图片</dt><dd>共 ${esc(imgs.length)}，断图 ${esc(broken)}，示例占位外链 ${esc(placeholderImgs)}，变形 ${esc(distorted)}</dd>
              <dt>CSS/SVG 资源</dt><dd>断资源 ${esc(brokenRes)}，示例占位外链 ${esc(placeholderRes)}；SVG ${esc(m.svg?.total ?? 0)} 个（可见 ${esc(m.svg?.visible ?? 0)}，动画 ${esc(m.svg?.animated ?? 0)}），渐变背景 ${esc(m.cssBackgrounds?.gradients ?? 0)}</dd>
              <dt>Mermaid / 平台占位</dt><dd>Mermaid 未渲染 ${esc(m.mermaid?.unrendered?.length ?? 0)}；平台组件占位 ${esc(m.platformWidgets?.length ?? 0)}</dd>
              <dt>横滑容器</dt><dd>可滚动 ${esc(hscroll.length)} 个${hscroll.length ? `（滚到底：${hscroll.every((s) => s.reachedMax) ? '是' : '否'}）` : ''}</dd>
              <dt>页面纵向滚动</dt><dd>${m.pageScroll?.pageScrollable ? `可滚 ${esc(m.pageScroll.maxScrollTop)}px，滚到底：${m.pageScroll.reachedBottom ? '是' : '否'}` : '无需纵向滚动'}</dd>
              <dt>加载等待</dt><dd>${esc(p.domErrors?.imageSettled === false ? '图片未全部就绪' : '资源就绪')}</dd>
            </dl>
            ${issueHtml}
            <details>
              <summary>原始指标（${esc(pid)}）</summary>
              <pre>${esc(JSON.stringify({ metrics: p.metrics, domErrors: p.domErrors }, null, 2))}</pre>
            </details>
          </div>`
        })
        .join('\n')
      const caseIssues = c.issues?.length
        ? `<ul>${c.issues.map((it) => `<li>${badge(it.severity)} <b>${esc(it.code)}</b>${it.profileId ? `（${esc(it.profileId)}）` : ''}：${esc(it.message)}</li>`).join('')}</ul>`
        : '<div class="small">无跨视口汇聚问题</div>'
      return `<section class="case" id="case-${esc(c.id)}">
        <h2>${esc(c.title)} <span class="small"><code>${esc(c.id)}</code> · 组件 ${esc(c.component)}</span></h2>
        <p>静态层：${badge(c.staticStatus)} ｜ 浏览器层：${badge(c.status)} ｜ 真机：${badge('untested')}</p>
        ${caseIssues}
        <div class="cards">${cards}</div>
      </section>`
    })
    .join('\n')

  const browserRows = Object.entries(payload.environment.browsers)
    .map(([name, v]) => `<li>${esc(name)}：<code>${esc(v.version)}</code>（Playwright ${esc(payload.environment.playwright)}）</li>`)
    .join('')

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>stylewx 兼容性浏览器层矩阵</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color: #1f2328; background: #f6f7f9; line-height: 1.6; }
  h1 { font-size: 24px; margin: 0 0 6px; }
  h2 { font-size: 18px; margin: 0 0 8px; }
  h3 { font-size: 15px; margin: 0 0 8px; }
  a { color: #0969da; }
  code { background: #eef1f4; padding: 1px 5px; border-radius: 4px; font-size: 12px; }
  .small { font-size: 12px; color: #57606a; }
  .meta { background: #fff; border: 1px solid #d0d7de; border-radius: 8px; padding: 14px 18px; margin-bottom: 18px; }
  .meta ul { margin: 6px 0 0; padding-left: 20px; }
  .notice { background: #fff8c5; border: 1px solid #d4a72c; border-radius: 8px; padding: 12px 16px; margin-bottom: 18px; }
  .badge { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; border: 1px solid transparent; white-space: nowrap; }
  .badge.pass { background: #dafbe1; color: #116329; border-color: #a4e7b5; }
  .badge.warn { background: #fff8c5; color: #7d4e00; border-color: #e6c75a; }
  .badge.fail { background: #ffebe9; color: #a40808; border-color: #ffb3ad; }
  .badge.untested { background: #eaeef2; color: #57606a; border-color: #c9d1d9; }
  table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #d0d7de; border-radius: 8px; overflow: hidden; margin-bottom: 18px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid #e1e4e8; text-align: left; vertical-align: top; font-size: 13px; }
  th { background: #f0f3f6; font-weight: 600; }
  tr:last-child td { border-bottom: 0; }
  .case { background: #fff; border: 1px solid #d0d7de; border-radius: 8px; padding: 16px 18px; margin-bottom: 18px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; margin-top: 12px; }
  .card { border: 1px solid #d8dee4; border-radius: 8px; padding: 12px; background: #fbfcfd; }
  .shot { display: block; max-width: 100%; height: auto; max-height: 420px; border: 1px solid #d0d7de; border-radius: 4px; background: #fff; margin-bottom: 6px; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 2px 10px; margin: 8px 0; font-size: 12px; }
  dt { color: #57606a; }
  dd { margin: 0; }
  ul { padding-left: 18px; margin: 6px 0; font-size: 12px; }
  details { margin-top: 8px; }
  pre { white-space: pre-wrap; word-break: break-word; background: #f6f8fa; border: 1px solid #e1e4e8; border-radius: 4px; padding: 8px; font-size: 11px; max-height: 320px; overflow: auto; }
  .case h2 .small { font-weight: 400; margin-left: 8px; }
</style>
</head>
<body>
<h1>stylewx 兼容性浏览器层矩阵</h1>
<div class="small">生成时间：${esc(payload.generatedAt)} ｜ 样刊：<code>${esc(payload.sample.dir)}</code> ｜ 用例 ${esc(payload.summary.totalCases)} 个 ｜ <a href="browser.json">browser.json</a> ｜ <a href="contact-sheet.html">总览联系表</a> ｜ <a href="anomaly-index.md">异常索引</a></div>

<div class="notice">
  <b>真机未验：</b>本页只代表真实 Playwright Chromium / WebKit 在指定视口下的可测指标，不是微信客户端实机结论。
  <ul>${REAL_DEVICE.map((d) => `<li>${esc(d.label)}：${badge('untested')} ${esc(d.reason)}</li>`).join('')}</ul>
</div>

<div class="meta">
  <b>环境</b>
  <ul>
    ${browserRows}
    <li>Node：<code>${esc(payload.environment.node)}</code> ｜ 平台：<code>${esc(payload.environment.platform)}</code></li>
    <li>视口：${payload.profiles.map((p) => `${esc(p.engine)} ${esc(p.width)}px`).join(' / ')}（全页原始截图，deviceScaleFactor=1）</li>
    <li>用例结果：通过 ${esc(payload.summary.pass)} ｜ 注意 ${esc(payload.summary.warn)} ｜ 失败 ${esc(payload.summary.fail)} ｜ 未测 ${esc(payload.summary.untested)}</li>
    <li>汇总：非同域占位断图用例 ${esc(payload.summary.casesWithBrokenImages)} ｜ 页面横向溢出异常用例 ${esc(payload.summary.casesWithUnexpectedOverflow)} ｜ 含预期横滑用例 ${esc(payload.summary.casesWithExpectedHscroll)} ｜ 示例占位外链用例 ${esc(payload.summary.casesWithPlaceholderExternal ?? 0)} ｜ Mermaid 未渲染用例 ${esc(payload.summary.casesWithMermaidUnrendered ?? 0)} ｜ 编码乱码用例 ${esc(payload.summary.casesWithCharsetMojibake ?? 0)} ｜ 截图降级/缺失用例 ${esc(payload.summary.casesWithScreenshotTruncated ?? 0)}/${esc(payload.summary.casesWithScreenshotMissing ?? 0)} ｜ 截图 ${esc(payload.summary.screenshotCount)} 张</li>
    <li>环境：${esc(payload.engineSummary?.chromium?.summaryLine ?? '')} ｜ ${esc(payload.engineSummary?.webkit?.summaryLine ?? '')}</li>
  </ul>
</div>

<table>
  <thead>
    <tr>
      <th>用例</th><th>组件</th><th>静态层</th>
      ${profileIds.map((pid) => `<th>${esc(pid)}</th>`).join('')}
      <th>浏览器层</th><th>真机</th>
    </tr>
  </thead>
  <tbody>
${summaryRow}
  </tbody>
</table>

${details}

<section class="case" id="real-device">
  <h2>真机（另列未验）</h2>
  <p>微信 Android / iOS / 鸿蒙真机均未接入，本次全部标记为 <span class="badge untested">未验</span>。浏览器仿真只能证明 Chromium/WebKit 渲染与可测交互，不能证明微信客户端会保留同样样式或手势可用。</p>
  <ul>${REAL_DEVICE.map((d) => `<li><b>${esc(d.label)}</b>：${badge('untested')} ${esc(d.reason)}</li>`).join('')}</ul>
</section>
</body>
</html>
`
}

function summarizeDetail(detail) {
  if (detail === undefined || detail === null) return null
  const raw = typeof detail === 'string' ? detail : JSON.stringify(detail)
  return raw.length > 1200 ? `${raw.slice(0, 1200)}…` : raw
}

function buildEngineSummary(payload) {
  const engineNames = [...new Set(payload.profiles.map((p) => p.engine))]
  const result = {}
  for (const engine of engineNames) {
    const profileIds = payload.profiles.filter((p) => p.engine === engine).map((p) => p.id)
    const comboStatusCounts = { pass: 0, warn: 0, fail: 0, untested: 0 }
    const caseWorstCounts = { pass: 0, warn: 0, fail: 0, untested: 0 }
    const issueCounts = {}
    const categoryCounts = {}
    const caseStatuses = {}
    const comboFlags = {
      placeholderExternalCombos: 0,
      mermaidUnrenderedCombos: 0,
      platformPlaceholderCombos: 0,
      charsetMojibakeCombos: 0,
      brokenResourceCombos: 0,
      expectedHscrollCombos: 0,
    }
    let screenshotCount = 0
    let comboTally = 0
    for (const c of payload.cases) {
      let worst = 'pass'
      for (const pid of profileIds) {
        const p = c.profiles[pid]
        if (!p) {
          worst = 'untested'
          continue
        }
        comboTally += 1
        comboStatusCounts[p.status] = (comboStatusCounts[p.status] ?? 0) + 1
        if (STATUS_RANK[p.status] > (STATUS_RANK[worst] ?? -1)) worst = p.status
        if (p.screenshot) screenshotCount += 1
        const codes = new Set()
        for (const it of p.issues ?? []) {
          codes.add(it.code)
          issueCounts[it.code] = (issueCounts[it.code] ?? 0) + 1
          const cat = it.category ?? 'other'
          categoryCounts[cat] = (categoryCounts[cat] ?? 0) + 1
        }
        if (codes.has('placeholder_external_unloaded')) comboFlags.placeholderExternalCombos += 1
        if (codes.has('mermaid_unrendered')) comboFlags.mermaidUnrenderedCombos += 1
        if (codes.has('platform_widget_placeholder')) comboFlags.platformPlaceholderCombos += 1
        if (codes.has('charset_mojibake')) comboFlags.charsetMojibakeCombos += 1
        if (codes.has('broken_resource') || codes.has('broken_image')) comboFlags.brokenResourceCombos += 1
        if ((p.metrics?.scrollers ?? []).some((s) => s.initiallyScrollable)) comboFlags.expectedHscrollCombos += 1
      }
      caseWorstCounts[worst] = (caseWorstCounts[worst] ?? 0) + 1
      caseStatuses[c.id] = worst
    }
    result[engine] = {
      engine,
      profiles: profileIds,
      combos: comboTally,
      screenshotCount,
      comboStatusCounts,
      caseWorstCounts,
      caseStatuses,
      issueCounts,
      categoryCounts,
      ...comboFlags,
      summaryLine: `${engine}：${profileIds.length} 视口 / ${comboTally} 组合（通过 ${comboStatusCounts.pass} / 注意 ${comboStatusCounts.warn} / 失败 ${comboStatusCounts.fail}），用例最差（${caseWorstCounts.pass} 通过 / ${caseWorstCounts.warn} 注意 / ${caseWorstCounts.fail} 失败）`,
    }
  }
  return result
}

function buildAnomalyIndex(payload) {
  const profileIds = payload.profiles.map((p) => p.id)
  const engineNames = Object.keys(payload.engineSummary)
  const anomalies = []
  const expectedHscroll = []
  for (const c of payload.cases) {
    for (const pid of profileIds) {
      const p = c.profiles[pid]
      if (!p) continue
      for (const it of p.issues ?? []) {
        anomalies.push({
          caseId: c.id,
          component: c.component,
          profileId: pid,
          engine: p.profile.engine,
          status: it.severity,
          code: it.code,
          category: it.category ?? 'other',
          message: it.message,
          screenshot: p.screenshot?.relativePath ?? null,
          detail: summarizeDetail(it.detail),
        })
      }
      for (const sc of (p.metrics?.scrollers ?? []).filter((s) => s.initiallyScrollable)) {
        expectedHscroll.push({
          caseId: c.id,
          component: c.component,
          profileId: pid,
          engine: p.profile.engine,
          selector: sc.selector,
          domPath: sc.domPath,
          clientWidth: sc.clientWidth,
          scrollWidth: sc.scrollWidth,
          maxScrollLeft: sc.maxScrollLeft,
          scrollLeftAfterSetMax: sc.scrollLeftAfterSetMax,
          reachedMax: sc.reachedMax,
          childCount: sc.childCount,
          screenshot: p.screenshot?.relativePath ?? null,
        })
      }
    }
  }
  const engineDifferences = []
  for (const c of payload.cases) {
    const engines = {}
    for (const engine of engineNames) {
      const pids = payload.profiles.filter((p) => p.engine === engine).map((p) => p.id)
      let worst = 'pass'
      const profileStatuses = {}
      const codes = new Set()
      const screenshots = {}
      for (const pid of pids) {
        const p = c.profiles[pid]
        if (!p) {
          worst = 'untested'
          continue
        }
        profileStatuses[pid] = p.status
        if (STATUS_RANK[p.status] > (STATUS_RANK[worst] ?? -1)) worst = p.status
        for (const it of p.issues ?? []) codes.add(it.code)
        if (p.screenshot) screenshots[pid] = p.screenshot.relativePath
      }
      engines[engine] = { worstStatus: worst, profileStatuses, issueCodes: [...codes].sort(), screenshots }
    }
    let statusesDiffer = false
    let issueCodesDiffer = false
    for (const a of engineNames) {
      for (const b of engineNames) {
        if (a >= b) continue
        if (engines[a].worstStatus !== engines[b].worstStatus) statusesDiffer = true
        if (JSON.stringify(engines[a].issueCodes) !== JSON.stringify(engines[b].issueCodes)) issueCodesDiffer = true
      }
    }
    if (statusesDiffer || issueCodesDiffer) {
      engineDifferences.push({
        id: c.id,
        component: c.component,
        title: c.title,
        staticStatus: c.staticStatus,
        statusesDiffer,
        issueCodesDiffer,
        engines,
      })
    }
  }
  return {
    schemaVersion: 1,
    layer: 'browser',
    generatedAt: payload.generatedAt,
    sample: payload.sample,
    environment: payload.environment,
    summary: payload.summary,
    perEngine: payload.engineSummary,
    engineDifferences,
    anomalies,
    expectedHscroll,
    realDevice: payload.realDevice,
    artifacts: payload.artifacts,
  }
}

function renderAnomalyMarkdown(index, payload) {
  const badge = { pass: '通过', warn: '注意', fail: '失败', untested: '未验' }
  const mdEsc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
  const lines = []
  lines.push('# stylewx 兼容性浏览器层 · 异常索引')
  lines.push('')
  lines.push(`- 生成时间：${index.generatedAt}`)
  lines.push(`- 样刊：\`${index.sample.dir}\`（${index.summary.totalCases} 例 × ${index.summary.profiles} 视口 = ${index.summary.totalCases * index.summary.profiles} 张截图）`)
  lines.push(`- 浏览器：${Object.entries(index.environment.browsers).map(([n, v]) => `${n} ${v.version}`).join(' / ')}（Playwright ${index.environment.playwright}）`)
  lines.push(`- 产物：\`browser.json\`、\`matrix.html\`、\`contact-sheet.html\`、\`contact-sheet.png\`、\`anomaly-index.json\`、\`shots/\``)
  lines.push('')
  lines.push('## 每引擎状态')
  lines.push('')
  lines.push('| 引擎 | 视口 | 组合 | 截图 | 组合 pass/warn/fail | 用例最差 pass/warn/fail | 占位外链组合 | Mermaid未渲染组合 | 平台占位组合 | 编码乱码组合 | 断资源组合 | 预期横滑组合 |')
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const [engine, s] of Object.entries(index.perEngine)) {
    lines.push(`| ${engine} | ${s.profiles.join(', ')} | ${s.combos} | ${s.screenshotCount} | ${s.comboStatusCounts.pass}/${s.comboStatusCounts.warn}/${s.comboStatusCounts.fail} | ${s.caseWorstCounts.pass}/${s.caseWorstCounts.warn}/${s.caseWorstCounts.fail} | ${s.placeholderExternalCombos} | ${s.mermaidUnrenderedCombos} | ${s.platformPlaceholderCombos} | ${s.charsetMojibakeCombos} | ${s.brokenResourceCombos} | ${s.expectedHscrollCombos} |`)
  }
  lines.push('')
  const firstProfileId = payload.profiles[0]?.id
  const compatModes = [...new Set(payload.cases.map((c) => c.profiles[firstProfileId]?.metrics?.document?.compatMode).filter(Boolean))]
  const charsetsByEngine = {}
  for (const engine of Object.keys(index.perEngine)) {
    const pid = payload.profiles.find((p) => p.engine === engine)?.id
    charsetsByEngine[engine] = [...new Set(payload.cases.map((c) => c.profiles[pid]?.metrics?.document?.characterSet).filter(Boolean))]
  }
  lines.push('## 输入与解码事实')
  lines.push('')
  const compatDesc = compatModes
    .map((m) => (m === 'BackCompat' ? '`BackCompat`（quirks，无 doctype）' : `\`${m}\`（standards）`))
    .join(' / ')
  lines.push(`- 所有用例直接加载原始 HTML，未包壳、未加 meta：文档模式 ${compatDesc || '未知'}。`)
  for (const [engine, sets] of Object.entries(charsetsByEngine)) {
    lines.push(`- ${engine} 实际解码字符集：${sets.map((s) => `\`${s}\``).join(' / ')}。`)
  }
  lines.push('- 真机（微信 Android / iOS / 鸿蒙）：未验，见文末。')
  lines.push('')
  lines.push('## 引擎差异')
  lines.push('')
  if (index.engineDifferences.length === 0) {
    lines.push('无跨引擎状态或问题码差异。')
  } else {
    lines.push('| 用例 | 组件 | 引擎状态与问题码 | 原图路径 |')
    lines.push('| --- | --- | --- | --- |')
    for (const d of index.engineDifferences) {
      const cells = Object.entries(d.engines)
        .map(([engine, e]) => `${engine}: **${badge[e.worstStatus] ?? e.worstStatus}** [${e.issueCodes.join(', ') || 'ok'}]`)
        .join('<br>')
      const shots = Object.entries(d.engines)
        .map(([engine, e]) => `${engine}: ${Object.values(e.screenshots).map((p) => `\`${p}\``).join(' ')}`)
        .join('<br>')
      lines.push(`| \`${mdEsc(d.id)}\` | ${mdEsc(d.component)} | ${cells} | ${shots} |`)
    }
  }
  lines.push('')
  lines.push('## 预期横滑（不是异常）')
  lines.push('')
  if (index.expectedHscroll.length === 0) {
    lines.push('无。')
  } else {
    lines.push('| 用例 | 引擎/视口 | 容器 | clientWidth → scrollWidth | 最大滚动 | 滚到底 | 原图 |')
    lines.push('| --- | --- | --- | --- | --- | --- | --- |')
    for (const h of index.expectedHscroll) {
      lines.push(`| \`${mdEsc(h.caseId)}\` | ${h.engine}/${h.profileId} | \`${mdEsc(h.selector)}\` | ${h.clientWidth} → ${h.scrollWidth} | ${h.maxScrollLeft}px（实际 ${h.scrollLeftAfterSetMax}） | ${h.reachedMax ? '是' : '否'} | \`${h.screenshot}\` |`)
    }
  }
  lines.push('')
  lines.push('## 异常索引（按类别汇总）')
  lines.push('')
  const grouped = new Map()
  for (const a of index.anomalies) {
    const key = `${a.category}|${a.caseId}|${a.severity}|${a.code}|${a.message}`
    if (!grouped.has(key)) {
      grouped.set(key, { ...a, profiles: new Set(), screenshots: new Set() })
    }
    const g = grouped.get(key)
    g.profiles.add(`${a.engine}/${a.profileId}`)
    if (a.screenshot) g.screenshots.add(a.screenshot)
  }
  const byCategory = new Map()
  for (const g of grouped.values()) {
    if (!byCategory.has(g.category)) byCategory.set(g.category, [])
    byCategory.get(g.category).push(g)
  }
  const categoryOrder = [
    'encoding',
    'layout-overflow',
    'layout-expected',
    'clipping',
    'resource-broken',
    'placeholder-external',
    'mermaid',
    'platform-placeholder',
    'hscroll',
    'image',
    'scroll',
    'runtime',
    'load',
  ]
  const categories = [...new Set([...categoryOrder, ...byCategory.keys()])].filter((c) => byCategory.has(c))
  for (const category of categories) {
    const items = byCategory.get(category).sort((a, b) => a.caseId.localeCompare(b.caseId) || a.code.localeCompare(b.code))
    lines.push(`### ${category}（${items.length} 组问题）`)
    lines.push('')
    lines.push('| 用例 | 严重度 | 代码 | 问题 | 视口 | 原图路径 |')
    lines.push('| --- | --- | --- | --- | --- | --- |')
    for (const g of items) {
      lines.push(`| \`${mdEsc(g.caseId)}\` | ${badge[g.status] ?? g.status} | \`${mdEsc(g.code)}\` | ${mdEsc(g.message)} | ${[...g.profiles].join(', ')} | ${[...g.screenshots].map((p) => `\`${p}\``).join(' ')} |`)
    }
    lines.push('')
  }
  lines.push('## 真机（另列未验）')
  lines.push('')
  for (const d of index.realDevice.platforms) {
    lines.push(`- ${d.label}：**未验** — ${d.reason}`)
  }
  lines.push('')
  return lines.join('\n')
}

function renderContactSheet(payload, options = {}) {
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  const statusLabel = { pass: '通过', warn: '注意', fail: '失败', untested: '未验' }
  const badge = (s) => `<span class="badge ${esc(s)}">${esc(statusLabel[s] ?? s)}</span>`
  const profileIds = payload.profiles.map((p) => p.id)
  const rows = payload.cases
    .map((c) => {
      const cells = profileIds
        .map((pid) => {
          const p = c.profiles[pid]
          if (!p) return `<div class="cell"><div class="head">${badge('untested')} <code>${esc(pid)}</code></div><div class="missing">无截图</div></div>`
          const imgs = p.screenshot
            ? `<a href="${esc(p.screenshot.relativePath)}" target="_blank" rel="noopener"><img src="${esc(p.screenshot.relativePath)}" ${options.print ? '' : 'loading="lazy"'} alt="${esc(c.id)} ${esc(pid)} 原始截图"></a>`
            : '<div class="missing">无截图</div>'
          const codes = [...new Set((p.issues ?? []).map((i) => i.code))]
          return `<div class="cell status-${esc(p.status)}">
            <div class="head">${badge(p.status)} <code>${esc(pid)}</code></div>
            ${imgs}
            <div class="cap"><a href="matrix.html#case-${esc(c.id)}"><code>${esc(c.id)}</code></a></div>
            <div class="codes">${esc(codes.join(' · ') || 'ok')}</div>
          </div>`
        })
        .join('\n')
      return `<section class="row">
        <div class="rowhead"><a href="matrix.html#case-${esc(c.id)}"><code>${esc(c.id)}</code></a> <span class="small">${esc(c.title)}</span></div>
        <div class="cells">${cells}</div>
      </section>`
    })
    .join('\n')
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>stylewx 兼容性浏览器层 · 总览联系表</title>
<style>
  body { margin: 0; padding: 18px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color: #1f2328; background: #f6f7f9; ${options.print ? 'width: 1840px;' : ''} }
  h1 { font-size: 22px; margin: 0 0 6px; }
  a { color: #0969da; }
  code { background: #eef1f4; padding: 1px 4px; border-radius: 4px; font-size: 12px; }
  .small { font-size: 12px; color: #57606a; }
  .top { background: #fff; border: 1px solid #d0d7de; border-radius: 8px; padding: 12px 14px; margin-bottom: 12px; }
  .notice { background: #fff8c5; border: 1px solid #d4a72c; border-radius: 8px; padding: 8px 12px; margin: 8px 0 0; font-size: 12px; }
  .row { background: #fff; border: 1px solid #d0d7de; border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; }
  .rowhead { margin-bottom: 6px; font-size: 12px; }
  .cells { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; }
  .cell { border: 1px solid #d8dee4; border-radius: 6px; padding: 6px; background: #fbfcfd; min-width: 0; }
  .cell.status-fail { border-color: #ffb3ad; }
  .cell.status-warn { border-color: #e6c75a; }
  .head { font-size: 11px; margin-bottom: 4px; white-space: nowrap; }
  .cell a img { display: block; width: 100%; height: ${options.print ? 210 : 190}px; object-fit: cover; object-position: top center; border: 1px solid #d0d7de; border-radius: 4px; background: #fff; }
  .cap { font-size: 11px; margin-top: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .codes { font-size: 10px; color: #57606a; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .missing { height: 120px; display: flex; align-items: center; justify-content: center; color: #a40808; font-size: 12px; }
  .badge { display: inline-block; padding: 0 5px; border-radius: 999px; font-size: 10px; font-weight: 600; border: 1px solid transparent; }
  .badge.pass { background: #dafbe1; color: #116329; border-color: #a4e7b5; }
  .badge.warn { background: #fff8c5; color: #7d4e00; border-color: #e6c75a; }
  .badge.fail { background: #ffebe9; color: #a40808; border-color: #ffb3ad; }
  .badge.untested { background: #eaeef2; color: #57606a; border-color: #c9d1d9; }
</style>
</head>
<body>
<h1>stylewx 兼容性浏览器层 · 总览联系表</h1>
<div class="top">
  <div class="small">生成时间：${esc(payload.generatedAt)} ｜ 样刊：<code>${esc(payload.sample.dir)}</code> ｜ 用例 ${esc(payload.summary.totalCases)} × 视口 ${esc(payload.summary.profiles)} = ${esc(payload.summary.screenshotCount)} 张截图 ｜ <a href="matrix.html">详细矩阵</a> ｜ <a href="anomaly-index.md">异常索引</a> ｜ <a href="browser.json">browser.json</a></div>
  <div class="small">${esc(payload.environment.browsers.chromium ? `Chromium ${payload.environment.browsers.chromium.version}` : '')} / ${esc(payload.environment.browsers.webkit ? `WebKit ${payload.environment.browsers.webkit.version}` : '')}（Playwright ${esc(payload.environment.playwright)}）｜ 缩略图仅展示页首，完整页请点原图路径；每格下方为问题代码。</div>
  <div class="notice"><b>真机未验：</b>微信 Android / iOS / 鸿蒙真机均未接入，本表只代表真实浏览器仿真，不替代真机结论。</div>
</div>
${rows}
</body>
</html>
`
}

async function run() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    process.stdout.write(HELP)
    return
  }
  const sampleDir = resolve(args.sample)
  const outDir = resolve(args.out)
  const { manifest, cases, manifestPath } = loadManifest(sampleDir)

  mkdirSync(outDir, { recursive: true })
  const shotsDir = join(outDir, 'shots')
  rmSync(shotsDir, { recursive: true, force: true })
  mkdirSync(shotsDir, { recursive: true })

  const playwright = playwrightVersion()
  const engines = {}
  const startedAt = new Date().toISOString()
  try {
    engines.chromium = await launchBrowser('chromium')
    engines.webkit = await launchBrowser('webkit')

    const userAgents = {}
    for (const engine of ['chromium', 'webkit']) {
      const ctx = await engines[engine].browser.newContext({ viewport: { width: 390, height: 844 } })
      const page = await ctx.newPage()
      userAgents[engine] = await page.evaluate(() => navigator.userAgent)
      await ctx.close()
    }

    const browserInfo = {}
    for (const engine of ['chromium', 'webkit']) {
      browserInfo[engine] = {
        version: engines[engine].version,
        executablePath: engines[engine].executablePath,
        userAgent: userAgents[engine],
      }
    }

    const results = []
    let screenshotCount = 0
    for (const c of cases) {
      const caseResult = {
        id: c.id,
        component: c.component,
        title: c.title,
        html: c.html,
        staticStatus: c.staticStatus,
        status: 'pass',
        realDeviceStatus: 'untested',
        issues: [],
        profiles: {},
      }
      const caseDir = safeCaseDir(c.index, c.id)
      for (const profile of PROFILES) {
        const engine = engines[profile.engine]
        const context = await engine.browser.newContext({
          viewport: { width: profile.width, height: profile.height },
          deviceScaleFactor: 1,
          hasTouch: true,
          isMobile: false,
        })
        const page = await context.newPage()
        const errors = {
          pageErrors: [],
          consoleErrors: [],
          failedRequests: [],
          imageWaitTimeout: false,
          imageSettled: null,
        }
        page.on('pageerror', (error) => {
          errors.pageErrors.push({ message: error.message, stack: error.stack ? error.stack.split('\n').slice(0, 4).join('\n') : null })
        })
        page.on('console', (msg) => {
          if (msg.type() === 'error') errors.consoleErrors.push({ text: msg.text(), location: msg.location() })
        })
        page.on('requestfailed', (request) => {
          errors.failedRequests.push({ url: request.url(), resourceType: request.resourceType(), error: request.failure()?.errorText ?? 'unknown' })
        })

        let metrics = null
        let screenshot = null
        try {
          await page.goto(pathToFileURL(c.htmlAbs).href, { waitUntil: 'domcontentloaded', timeout: 30000 })
          const ready = await waitForReady(page)
          errors.imageSettled = ready.imagesSettled
          errors.imageWaitTimeout = !ready.imagesSettled
          metrics = await page.evaluate(collectMetricsInPage)
          const relPath = `shots/${caseDir}/${profile.id}.png`
          const absPath = join(outDir, relPath)
          mkdirSync(dirname(absPath), { recursive: true })
          try {
            await page.screenshot({ path: absPath, fullPage: true, animations: 'disabled', timeout: 120000 })
            const size = pngSize(absPath)
            screenshot = {
              relativePath: relPath,
              fullPage: true,
              format: 'png',
              width: size?.width ?? null,
              height: size?.height ?? null,
            }
          } catch (shotError) {
            const shotMessage = shotError instanceof Error ? shotError.message : String(shotError)
            if (/Cannot take screenshot larger than 32767|larger than 32767/i.test(shotMessage)) {
              await page.evaluate(() => window.scrollTo(0, 0))
              await page.screenshot({ path: absPath, fullPage: false, animations: 'disabled', timeout: 60000 })
              const size = pngSize(absPath)
              screenshot = {
                relativePath: relPath,
                fullPage: false,
                format: 'png',
                captureMode: 'viewport-fallback-max-dimension',
                declaredPageHeight: metrics.document?.scrollHeight ?? null,
                width: size?.width ?? null,
                height: size?.height ?? null,
                captureNote: '整页高度超出浏览器单图 32767px 上限，保存视口原图；未修改原始页面，完整布局指标见 metrics',
              }
            } else {
              throw shotError
            }
          }
          screenshotCount += 1
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (metrics) {
            metrics.captureError = message
          } else {
            metrics = {
              loadError: message,
              viewport: { width: profile.width, height: profile.height, devicePixelRatio: 1 },
              document: {},
              overflow: { pageHorizontalOverflow: 0, pageVerticalOverflow: 0, unexpectedElements: [], expectedBleedElements: [], transformOverflowElements: [], unexpectedCount: 0, expectedBleedCount: 0, transformOverflowCount: 0 },
              clipping: [],
              images: [],
              resources: [],
              cssBackgrounds: { gradients: 0, urlCount: 0, entries: [] },
              svgImages: [],
              svg: { total: 0, visible: 0, hidden: 0, zeroSized: 0, animated: 0, withImage: 0, withUse: 0, elements: [] },
              mermaid: { total: 0, rendered: 0, unrendered: [] },
              platformWidgets: [],
              scrollers: [],
              pageScroll: { pageScrollable: false, reachedBottom: true, innerHeight: profile.height, scrollHeight: profile.height, maxScrollTop: 0, scrollYAfterScrollToBottom: 0, restoredScrollY: 0 },
            }
          }
        } finally {
          await context.close()
        }

        const profileResult = evaluateProfile(metrics, errors, profile, screenshot, c)
        if (metrics.loadError) {
          profileResult.status = 'fail'
          profileResult.issues.unshift({
            severity: 'fail',
            code: 'case_load_failed',
            category: 'load',
            message: `页面加载或采集失败：${metrics.loadError}`,
          })
        }
        caseResult.profiles[profile.id] = profileResult
        for (const issue of profileResult.issues) {
          caseResult.issues.push({ ...issue, profileId: profile.id })
        }
      }
      const statuses = Object.values(caseResult.profiles).map((p) => p.status)
      caseResult.status = statuses.includes('fail') ? 'fail' : statuses.includes('warn') ? 'warn' : 'pass'
      results.push(caseResult)
    }

    const profileMeta = PROFILES.map((p) => ({ ...p, deviceScaleFactor: 1, fullPage: true }))
    const countCases = (predicate) =>
      results.filter((r) => Object.values(r.profiles).some((p) => predicate(p))).length
    const countCasesWithCode = (code) => countCases((p) => (p.issues ?? []).some((i) => i.code === code))
    const summary = {
      totalCases: results.length,
      pass: results.filter((r) => r.status === 'pass').length,
      warn: results.filter((r) => r.status === 'warn').length,
      fail: results.filter((r) => r.status === 'fail').length,
      untested: results.filter((r) => r.status === 'untested').length,
      profiles: PROFILES.length,
      screenshotCount,
      casesWithBrokenImages: countCases((p) => (p.metrics?.images ?? []).some((i) => !i.loaded && !i.placeholderHost)),
      casesWithBrokenResources: countCases((p) => (p.metrics?.resources ?? []).some((r) => !r.loaded && !r.placeholderHost)),
      casesWithPlaceholderExternal: countCasesWithCode('placeholder_external_unloaded'),
      casesWithMermaidUnrendered: countCasesWithCode('mermaid_unrendered'),
      casesWithPlatformPlaceholder: countCasesWithCode('platform_widget_placeholder'),
      casesWithCharsetMojibake: countCasesWithCode('charset_mojibake'),
      casesWithScreenshotTruncated: countCases((p) => p.screenshot?.captureMode === 'viewport-fallback-max-dimension'),
      casesWithScreenshotMissing: countCases((p) => !p.screenshot),
      casesWithUnexpectedOverflow: countCases(
        (p) => (p.metrics?.overflow?.unexpectedCount ?? 0) > 0 && (p.metrics?.overflow?.pageHorizontalOverflow ?? 0) > 1,
      ),
      casesWithExpectedHscroll: countCases((p) => (p.metrics?.scrollers ?? []).some((s) => s.initiallyScrollable)),
    }

    const payload = {
      schemaVersion: 1,
      layer: 'browser',
      generatedAt: startedAt,
      finishedAt: new Date().toISOString(),
      sample: {
        dir: sampleDir,
        manifest: manifestPath,
        version: manifest.version,
        caseCount: cases.length,
      },
      environment: {
        node: process.version,
        platform: `${process.platform} ${process.arch}`,
        playwright,
        browsers: browserInfo,
      },
      profiles: profileMeta,
      realDevice: {
        status: 'untested',
        platforms: REAL_DEVICE,
      },
      summary,
      cases: results,
    }
    payload.engineSummary = buildEngineSummary(payload)
    payload.artifacts = {
      browserJson: 'browser.json',
      matrixHtml: 'matrix.html',
      contactSheetHtml: 'contact-sheet.html',
      contactSheetPng: 'contact-sheet.png',
      anomalyIndexJson: 'anomaly-index.json',
      anomalyIndexMd: 'anomaly-index.md',
      shotsDir: 'shots/',
    }

    writeFileSync(join(outDir, 'contact-sheet.html'), renderContactSheet(payload))
    const printHtmlPath = join(outDir, '.contact-sheet-print.html')
    const contactPngPath = join(outDir, 'contact-sheet.png')
    writeFileSync(printHtmlPath, renderContactSheet(payload, { print: true }))
    const contactContext = await engines.chromium.browser.newContext({
      viewport: { width: 1880, height: 1200 },
      deviceScaleFactor: 1,
    })
    let contactSheetPng = null
    try {
      const contactPage = await contactContext.newPage()
      await contactPage.goto(pathToFileURL(printHtmlPath).href, { waitUntil: 'load', timeout: 30000 })
      await contactPage.waitForFunction(
        () => Array.from(document.images).every((img) => img.complete && img.naturalWidth > 0),
        null,
        { timeout: 60000 },
      )
      await contactPage.screenshot({ path: contactPngPath, fullPage: true, timeout: 60000 })
      const contactSize = pngSize(contactPngPath)
      contactSheetPng = {
        relativePath: 'contact-sheet.png',
        width: contactSize?.width ?? null,
        height: contactSize?.height ?? null,
        thumbnails: results.reduce((n, c) => n + Object.values(c.profiles).filter((p) => p.screenshot).length, 0),
      }
    } finally {
      await contactContext.close()
      rmSync(printHtmlPath, { force: true })
    }
    payload.artifacts.contactSheetPng = contactSheetPng

    const anomalyIndex = buildAnomalyIndex(payload)
    writeFileSync(join(outDir, 'anomaly-index.json'), JSON.stringify(anomalyIndex, null, 2) + '\n')
    writeFileSync(join(outDir, 'anomaly-index.md'), renderAnomalyMarkdown(anomalyIndex, payload))
    writeFileSync(join(outDir, 'browser.json'), JSON.stringify(payload, null, 2) + '\n')
    writeFileSync(join(outDir, 'matrix.html'), renderMatrix(payload))

    const lines = [
      '浏览器层检查完成（真实 Playwright Chromium 360/412、WebKit 375/390/430）',
      `  样刊：${sampleDir}`,
      `  用例：${summary.totalCases} 个（pass ${summary.pass} / warn ${summary.warn} / fail ${summary.fail}）`,
      `  异常计数：非同域占位断图用例 ${summary.casesWithBrokenImages} ｜ 断资源用例 ${summary.casesWithBrokenResources} ｜ 非预期横向溢出用例 ${summary.casesWithUnexpectedOverflow} ｜ 预期横滑用例 ${summary.casesWithExpectedHscroll}`,
      `  分类计数：示例占位外链用例 ${summary.casesWithPlaceholderExternal} ｜ Mermaid 未渲染 ${summary.casesWithMermaidUnrendered} ｜ 平台组件占位 ${summary.casesWithPlatformPlaceholder} ｜ 编码乱码 ${summary.casesWithCharsetMojibake} ｜ 截图降级/缺失 ${summary.casesWithScreenshotTruncated}/${summary.casesWithScreenshotMissing}`,
      `  每引擎：${Object.values(payload.engineSummary).map((s) => s.summaryLine).join(' ｜ ')}`,
      `  截图：${screenshotCount} 张 → ${join(outDir, 'shots')}`,
      `  总览联系表：${join(outDir, 'contact-sheet.html')} / contact-sheet.png`,
      `  异常索引：${join(outDir, 'anomaly-index.md')} / anomaly-index.json`,
      `  结果：${join(outDir, 'browser.json')} ｜ 矩阵：${join(outDir, 'matrix.html')}`,
      '  真机：微信 Android / iOS / 鸿蒙均未验（另列，不代表通过）',
    ]
    process.stdout.write(lines.join('\n') + '\n')
    if (summary.fail > 0 && !args.reportOnly) process.exitCode = 1
  } finally {
    for (const engine of Object.values(engines)) {
      if (engine?.browser) await engine.browser.close()
    }
  }
}

run().catch((error) => {
  process.stderr.write(`[compat-browser] 失败：${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
