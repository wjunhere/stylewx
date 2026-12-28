/**
 * L1 静态兼容性检查：校验器复用、诊断、标记/必需样式/素材核对。
 *
 * 只做静态事实核对，不发起网络请求、不启动浏览器；外链资源一律记为未加载。
 */
import { existsSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { parseComponents, resolveComponentName } from '@stylewx/components'
import { parseStyleDeclarations } from '@stylewx/theme'
import { parseHtml } from '@stylewx/validator'

/** 各组件在静态产物里必须具备的样式 / 标签 / 占位属性 / 素材类型。 */
const REQUIREMENTS = {
  image: {
    styles: [{ property: 'display', value: 'block' }, { property: 'width', value: '100%' }],
    assets: ['img'],
  },
  gallery: {
    styles: [{ property: 'display', value: 'flex' }, { property: 'flex-wrap', value: 'wrap' }],
    assets: ['img'],
  },
  hscroll: {
    styles: [
      { property: 'overflow-x', value: 'auto' },
      { property: 'overflow-y', value: 'hidden' },
    ],
    assets: ['img'],
  },
  'image-card': {
    styles: [{ property: 'display', value: 'flex' }, { property: 'object-fit', value: 'cover' }],
    assets: ['img'],
  },
  carousel: {
    styles: [{ property: 'overflow', value: 'hidden' }],
    tags: ['svg'],
    assets: ['svg-image'],
  },
  video: {
    styles: [{ property: 'overflow', value: 'hidden' }],
    tags: ['svg'],
    assets: ['svg-image'],
    attrs: { 'data-swx-video': '1', 'data-swx-video-title': null },
  },
  music: {
    styles: [{ property: 'display', value: 'flex' }, { property: 'gap', value: '' }],
    attrs: {
      'data-swx-music': '1',
      'data-swx-music-song': null,
      'data-swx-music-clue': null,
    },
  },
  search: {
    styles: [{ property: 'display', value: 'flex' }, { property: 'flex-wrap', value: 'wrap' }],
    attrs: { 'data-swx-search': '1', 'data-swx-search-keywords': null },
  },
  bleed: {
    styles: [{ property: 'width', value: '100%' }],
    assets: ['img'],
  },
  screen: {
    styles: [
      { property: 'display', value: 'flex' },
      { property: 'background-color', value: '' },
      { property: 'color', value: '' },
      { property: 'padding', value: '' },
    ],
  },
  overlap: {
    styles: [{ property: 'transform', value: '' }, { property: 'margin', value: '' }],
  },
  card: {
    styles: [
      { property: 'background-color', value: '' },
      { property: 'border', value: '' },
      { property: 'border-radius', value: '' },
      { property: 'padding', value: '' },
    ],
  },
  timeline: {
    styles: [
      { property: 'background-color', value: '' },
      { property: 'border-radius', value: '' },
      { property: 'display', value: 'flex' },
    ],
  },
  steps: {
    styles: [
      { property: 'background-color', value: '' },
      { property: 'border-radius', value: '' },
      { property: 'display', value: 'flex' },
    ],
  },
  compare: {
    styles: [
      { property: 'display', value: 'flex' },
      { property: 'gap', value: '' },
      { property: 'flex-direction', value: '' },
    ],
  },
  quote: {
    styles: [{ property: 'border-top', value: '' }, { property: 'padding-top', value: '' }],
  },
  toc: {
    styles: [
      { property: 'background-color', value: '' },
      { property: 'border-radius', value: '' },
      { property: 'padding', value: '' },
    ],
  },
  split: {
    styles: [{ property: 'display', value: 'flex' }, { property: 'flex-direction', value: '' }],
  },
  col: {
    styles: [
      { property: 'flex', value: '' },
      { property: 'min-width', value: '' },
      { property: 'box-sizing', value: 'border-box' },
    ],
  },
  vtext: {
    styles: [{ property: 'writing-mode', value: 'vertical-rl' }],
  },
  fold: {
    styles: [
      { property: 'overflow-y', value: 'auto' },
      { property: 'overflow-x', value: 'hidden' },
    ],
  },
  hero: {
    styles: [
      { property: 'background-image', value: 'url(' },
      { property: 'background-size', value: 'cover' },
      { property: 'min-height', value: '' },
    ],
    assets: ['background-image'],
  },
  divider: {
    styles: [{ property: 'margin', value: '' }],
  },
  'section-title': {
    styles: [{ property: 'background-image', value: '' }, { property: 'text-align', value: '' }],
  },
  badge: {
    styles: [
      { property: 'display', value: 'inline-block' },
      { property: 'border-radius', value: '' },
      { property: 'background-color', value: '' },
    ],
  },
  callout: {
    styles: [
      { property: 'background-color', value: '' },
      { property: 'border-left', value: '' },
      { property: 'padding', value: '' },
    ],
  },
  background: {
    styles: [
      { property: 'border-radius', value: '' },
      { property: 'padding', value: '' },
    ],
  },
  canvas: {
    styles: [
      { property: 'background-image', value: '' },
      { property: 'background-color', value: '' },
      { property: 'border', value: '' },
    ],
  },
  draw: {
    styles: [{ property: 'display', value: 'block' }],
    tags: ['svg'],
  },
  reveal: {
    styles: [{ property: 'display', value: 'block' }],
    tags: ['svg', 'animate'],
  },
  progress: {
    styles: [{ property: 'display', value: 'flex' }],
    tags: ['svg', 'animate'],
  },
  pulse: {
    styles: [
      { property: 'display', value: 'flex' },
      { property: 'gap', value: '' },
      { property: 'background-color', value: '' },
    ],
    tags: ['svg', 'animate'],
  },
  cover: {
    styles: [{ property: 'overflow', value: 'hidden' }],
    tags: ['svg'],
    assets: ['svg-image'],
  },
  'end-card': {
    styles: [
      { property: 'background-image', value: '' },
      { property: 'text-align', value: 'center' },
      { property: 'border-radius', value: '' },
    ],
  },
  mermaid: {
    styles: [
      { property: 'background-color', value: '' },
      { property: 'padding', value: '' },
    ],
    attrs: { 'data-swx-mermaid': null },
  },
}

function propOf(props, name) {
  if (!props) return undefined
  if (name in props) return props[name]
  const camel = name.replace(/-([a-z])/g, (_m, ch) => ch.toUpperCase())
  if (camel in props) return props[camel]
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(props)) {
    if (key.toLowerCase() === lower) return value
  }
  return undefined
}

function isElement(node) {
  return node.type === 'element' && typeof node.tagName === 'string'
}

function textValue(value) {
  if (value === undefined || value === null) return ''
  return String(value)
}

function extractStyleUrls(style) {
  const urls = []
  for (const decl of parseStyleDeclarations(style)) {
    const re = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi
    let match
    while ((match = re.exec(decl.value)) !== null) {
      const url = (match[1] ?? match[2] ?? match[3] ?? '').trim()
      if (url && !url.startsWith('#')) urls.push({ url, kind: 'background-image', property: decl.property })
    }
  }
  return urls
}

function elementFacts(node) {
  if (!isElement(node)) return { tags: new Set(), decls: [], assets: [] }
  const tag = node.tagName.toLowerCase()
  const props = node.properties ?? {}
  const tags = new Set([tag])
  const decls = []
  const assets = []
  const style = textValue(propOf(props, 'style')).trim()
  if (style) {
    for (const decl of parseStyleDeclarations(style)) {
      decls.push({ property: decl.property.toLowerCase(), value: decl.value })
    }
    assets.push(...extractStyleUrls(style))
  }
  if (tag === 'img') {
    const src = textValue(propOf(props, 'src')).trim()
    if (src) assets.push({ url: src, kind: 'img' })
  }
  if (tag === 'image') {
    const href = textValue(propOf(props, 'href') ?? propOf(props, 'xlink:href') ?? propOf(props, 'xlinkhref')).trim()
    if (href) assets.push({ url: href, kind: 'svg-image' })
  }
  if (tag === 'video' || tag === 'audio' || tag === 'source') {
    const src = textValue(propOf(props, 'src')).trim()
    if (src) assets.push({ url: src, kind: tag })
  }
  return { tags, decls, assets }
}

function analyzeSubtree(root) {
  const tags = new Set()
  const decls = []
  const assets = []
  const walk = (node) => {
    if (!isElement(node)) return
    const facts = elementFacts(node)
    for (const tag of facts.tags) tags.add(tag)
    decls.push(...facts.decls)
    assets.push(...facts.assets)
    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child)
    }
  }
  walk(root)
  return { tags, decls, assets }
}

function collectTree(ast) {
  const markers = []
  const assets = []
  let rootSection = null
  const walk = (node, depth) => {
    if (!isElement(node)) {
      if (Array.isArray(node.children)) {
        for (const child of node.children) walk(child, depth)
      }
      return
    }
    const tag = node.tagName.toLowerCase()
    const props = node.properties ?? {}
    if (rootSection === null && depth === 0 && tag === 'section') rootSection = node
    const markerName = propOf(props, 'data-swx')
    if (typeof markerName === 'string' && markerName) {
      markers.push({ name: markerName, node })
    }
    assets.push(...elementFacts(node).assets)
    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child, depth + 1)
    }
  }
  walk(ast, 0)
  return { markers, assets, rootSection }
}

function collectComponentNodes(nodes, out = []) {
  for (const node of nodes) {
    if (node.type === 'component') {
      out.push(node.name)
      collectComponentNodes(node.children, out)
    }
  }
  return out
}

function extractInputAssets(markdown) {
  const urls = []
  const seen = new Set()
  const add = (raw) => {
    const url = String(raw ?? '').trim()
    if (!url || seen.has(url)) return
    seen.add(url)
    urls.push(url)
  }
  const imageRe = /!\[[^\]]*\]\(\s*([^\s)]+)(?:\s+["'][^"']*["'])?\s*\)/g
  let match
  while ((match = imageRe.exec(markdown)) !== null) add(match[1])
  const propRe = /(?<![-\w])(?:src|image)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'}]+))/g
  while ((match = propRe.exec(markdown)) !== null) add(match[1] ?? match[2] ?? match[3])
  const htmlImgRe = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi
  while ((match = htmlImgRe.exec(markdown)) !== null) add(match[1])
  return urls
}

function urlVariants(url) {
  const out = new Set([url])
  try {
    out.add(decodeURIComponent(url))
  } catch {
    // 不是合法 percent-encoding 时保留原样比较
  }
  return out
}

function validateDataUri(url) {
  const comma = url.indexOf(',')
  if (!/^data:/i.test(url) || comma < 0) return { ok: false, reason: 'data URI 缺少 header 或逗号分隔的载荷' }
  const meta = url.slice(5, comma)
  const payload = url.slice(comma + 1)
  if (!/^image\//i.test(meta)) return { ok: false, reason: `非图片 data URI（${meta || '空 header'}）` }
  let bytes
  if (/;base64(?:;|$)/i.test(meta)) {
    if (!payload || !/^[A-Za-z0-9+/=\s]+$/.test(payload)) {
      return { ok: false, reason: 'base64 载荷为空或字符集非法' }
    }
    bytes = Buffer.from(payload, 'base64')
  } else {
    try {
      bytes = Buffer.from(decodeURIComponent(payload), 'utf8')
    } catch {
      return { ok: false, reason: '非 base64 data URI 载荷无法解码' }
    }
  }
  if (bytes.length === 0) return { ok: false, reason: 'data URI 载荷为空' }
  if (/svg\+xml/i.test(meta)) {
    const text = bytes.toString('utf8')
    if (!/<svg[\s>]/i.test(text)) return { ok: false, reason: 'SVG data URI 解码后不含 <svg> 根元素' }
  }
  if (/png/i.test(meta)) {
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    if (!sig.every((byte, i) => bytes[i] === byte)) return { ok: false, reason: 'PNG data URI 魔数不匹配' }
  }
  return { ok: true, bytes: bytes.length }
}

function classifyAssets(entries, outDir, caseDir) {
  const result = []
  const seen = new Set()
  for (const entry of entries) {
    const key = `${entry.kind}\u0000${entry.url}`
    if (seen.has(key)) continue
    seen.add(key)
    const url = entry.url.trim()
    const item = { url, kind: entry.kind, classification: 'external', loaded: false }
    if (/^data:/i.test(url)) {
      const check = validateDataUri(url)
      item.classification = 'inline'
      item.loaded = check.ok
      item.detail = check.ok ? `inline ${check.bytes} bytes` : check.reason
      if (!check.ok) item.invalid = true
    } else if (/^https?:\/\//i.test(url) || url.startsWith('//')) {
      item.classification = 'external'
      item.loaded = false
      item.detail = '静态层未加载外部资源'
    } else if (/^[a-z][a-z0-9+.-]*:/i.test(url)) {
      item.classification = 'external'
      item.loaded = false
      item.detail = '未知协议，静态层未加载'
    } else if (url && !url.startsWith('#')) {
      const target = resolve(caseDir, url)
      const rel = relative(outDir, target)
      const inside = rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
      item.classification = 'local'
      if (!inside) {
        item.loaded = false
        item.detail = '相对路径越出输出目录'
        item.missing = true
      } else if (!existsSync(target) || statSync(target).size === 0) {
        item.loaded = false
        item.detail = '本地素材不存在或为空'
        item.missing = true
      } else {
        item.loaded = true
        item.detail = `本地素材 ${statSync(target).size} bytes`
      }
    } else {
      item.classification = 'fragment'
      item.loaded = false
    }
    result.push(item)
  }
  return result
}

function styleSatisfies(decls, req) {
  const prop = req.property.toLowerCase()
  const valueWant = (req.value ?? '').toLowerCase()
  return decls.some((decl) => {
    if (decl.property !== prop) return false
    if (!valueWant) return true
    return decl.value.toLowerCase().includes(valueWant)
  })
}

function buildChecks({ markdown, html, outDir, caseDir, renderError }) {
  const errors = []
  const warnings = []
  if (renderError) {
    errors.push({ check: 'render', message: renderError })
    return {
      checks: { render: { ok: false, error: renderError } },
      errors,
      warnings,
    }
  }

  const ast = parseHtml(html)
  const tree = collectTree(ast)
  const expectedComponents = collectComponentNodes(parseComponents(markdown))

  // 1. 文档根节点样式
  const rootStyle = tree.rootSection ? textValue(propOf(tree.rootSection.properties ?? {}, 'style')).trim() : ''
  const rootDecls = rootStyle ? parseStyleDeclarations(rootStyle) : []
  const rootHasFont = rootDecls.some((d) => d.property.toLowerCase() === 'font-family')
  const rootCheck = { ok: Boolean(tree.rootSection && rootStyle && rootHasFont) }
  if (!rootCheck.ok) {
    const message = !tree.rootSection
      ? '缺少顶层 <section> 根节点'
      : !rootStyle
        ? '顶层 <section> 缺少内联 style'
        : '顶层 <section> style 缺少 font-family（主题基础样式未内联）'
    rootCheck.message = message
    errors.push({ check: 'document-root-style', message })
  }

  // 2. 输入组件与输出 data-swx 标记计数
  const expectedCounts = {}
  for (const name of expectedComponents) expectedCounts[name] = (expectedCounts[name] ?? 0) + 1
  const actualCounts = {}
  for (const marker of tree.markers) actualCounts[marker.name] = (actualCounts[marker.name] ?? 0) + 1
  const missingMarkers = []
  for (const [name, count] of Object.entries(expectedCounts)) {
    if ((actualCounts[name] ?? 0) < count) {
      missingMarkers.push({ name, expected: count, actual: actualCounts[name] ?? 0 })
    }
  }
  const markerCheck = { ok: missingMarkers.length === 0, expected: expectedCounts, actual: actualCounts, missing: missingMarkers }
  if (!markerCheck.ok) {
    errors.push({
      check: 'component-markers',
      message: `组件标记缺失：${missingMarkers.map((m) => `${m.name} 期望 ${m.expected} 实际 ${m.actual}`).join('；')}`,
    })
  }

  // 3. 所有标记元素必须有非空内联 style
  const markersWithoutStyle = []
  for (const marker of tree.markers) {
    const style = textValue(propOf(marker.node.properties ?? {}, 'style')).trim()
    if (!style) markersWithoutStyle.push(marker.name)
  }
  if (markersWithoutStyle.length > 0) {
    errors.push({
      check: 'component-marker-style',
      message: `标记元素缺少内联 style：${markersWithoutStyle.join('、')}`,
    })
  }

  // 4. 逐组件必需样式 / 标签 / 属性 / 素材
  const requirementFailures = []
  const markerAnalyses = []
  for (const marker of tree.markers) {
    const canonical = resolveComponentName(marker.name) ?? marker.name
    const req = REQUIREMENTS[canonical]
    const analysis = analyzeSubtree(marker.node)
    markerAnalyses.push({ name: marker.name, canonical })
    if (!req) continue
    for (const styleReq of req.styles ?? []) {
      if (!styleSatisfies(analysis.decls, styleReq)) {
        const want = `${styleReq.property}${styleReq.value ? `:${styleReq.value}` : ''}`
        requirementFailures.push({ component: canonical, kind: 'style', detail: `缺少必需样式 ${want}` })
      }
    }
    for (const tag of req.tags ?? []) {
      if (!analysis.tags.has(tag.toLowerCase())) {
        requirementFailures.push({ component: canonical, kind: 'tag', detail: `缺少必需标签 <${tag}>` })
      }
    }
    for (const [attr, expected] of Object.entries(req.attrs ?? {})) {
      const raw = textValue(propOf(marker.node.properties ?? {}, attr)).trim()
      if (!raw || (expected !== null && expected !== undefined && raw !== expected)) {
        requirementFailures.push({
          component: canonical,
          kind: 'attr',
          detail: `标记缺少属性 ${attr}${expected ? `=${expected}` : ''}（实际 ${raw || '空'}）`,
        })
      }
    }
    for (const kind of req.assets ?? []) {
      if (!analysis.assets.some((asset) => asset.kind === kind)) {
        requirementFailures.push({ component: canonical, kind: 'asset', detail: `缺少必需素材类型 ${kind}` })
      }
    }
  }
  if (requirementFailures.length > 0) {
    errors.push({
      check: 'component-requirements',
      message: requirementFailures.map((f) => `${f.component} ${f.kind}: ${f.detail}`).join('；'),
    })
  }

  // 5. 输入素材必须出现在输出里
  const expectedAssets = extractInputAssets(markdown)
  const classified = classifyAssets(tree.assets, outDir, caseDir)
  const outputUrls = new Set(classified.flatMap((item) => [...urlVariants(item.url)]))
  const missingInputAssets = expectedAssets.filter((url) => {
    const variants = [...urlVariants(url)]
    return !variants.some((candidate) => outputUrls.has(candidate))
  })
  if (missingInputAssets.length > 0) {
    errors.push({
      check: 'input-assets-preserved',
      message: `输入中的素材未出现在渲染输出：${missingInputAssets.join('、')}`,
    })
  }

  // 6. 素材加载状态：外链未加载只到 warn，不得 pass
  const externalUnloaded = classified.filter((item) => item.classification === 'external' && !item.loaded)
  if (externalUnloaded.length > 0) {
    warnings.push({
      check: 'external-assets-not-loaded',
      message: `外部资源未加载（${externalUnloaded.length} 项），静态层不得判 pass：${externalUnloaded
        .map((item) => item.url)
        .join('、')}`,
    })
  }
  const invalidInline = classified.filter((item) => item.classification === 'inline' && !item.loaded)
  if (invalidInline.length > 0) {
    errors.push({
      check: 'inline-assets-invalid',
      message: `内联素材无效：${invalidInline.map((item) => `${item.url.slice(0, 80)} (${item.detail})`).join('；')}`,
    })
  }
  const missingLocal = classified.filter((item) => item.classification === 'local' && !item.loaded)
  if (missingLocal.length > 0) {
    errors.push({
      check: 'local-assets-missing',
      message: `本地素材缺失：${missingLocal.map((item) => `${item.url} (${item.detail})`).join('；')}`,
    })
  }

  // 7. Mermaid 在 core 静态编译里仍是占位符，需要 service 运行时出图
  if (markerAnalyses.some((m) => m.canonical === 'mermaid')) {
    warnings.push({
      check: 'mermaid-runtime-render-deferred',
      message: 'Mermaid 组件静态产物为 data-swx-mermaid 占位符，实际出图依赖 @stylewx/service 的 Mermaid 渲染管线。',
    })
  }

  const checks = {
    render: { ok: true },
    documentRootStyle: rootCheck,
    componentMarkers: markerCheck,
    componentMarkerStyle: { ok: markersWithoutStyle.length === 0, missing: markersWithoutStyle },
    componentRequirements: {
      ok: requirementFailures.length === 0,
      failures: requirementFailures,
      checkedComponents: [...new Set(markerAnalyses.map((m) => m.canonical))],
    },
    inputAssets: {
      expected: expectedAssets,
      missing: missingInputAssets,
    },
    assets: {
      entries: classified,
      externalUnloaded: externalUnloaded.map((item) => item.url),
      invalidInline: invalidInline.map((item) => ({ url: item.url, detail: item.detail })),
      missingLocal: missingLocal.map((item) => ({ url: item.url, detail: item.detail })),
    },
  }
  return { checks, errors, warnings }
}

export function evaluateCase({ markdown, html, outDir, caseDir, diagnostics, validation, renderError }) {
  const { checks, errors, warnings } = buildChecks({ markdown, html, outDir, caseDir, renderError })
  if (!renderError) {
    for (const diag of diagnostics ?? []) {
      if (diag.level === 'error') {
        errors.push({ check: 'render-diagnostic', message: `${diag.component}: ${diag.message}` })
      } else {
        warnings.push({ check: 'render-diagnostic', message: `${diag.component}: ${diag.message}` })
      }
    }
    for (const issue of validation?.issues ?? []) {
      if (issue.severity === 'error') {
        errors.push({ check: `validator:${issue.rule}`, message: `${issue.location}: ${issue.message}` })
      } else if (issue.severity === 'warning') {
        warnings.push({ check: `validator:${issue.rule}`, message: `${issue.location}: ${issue.message}` })
      }
    }
  }
  const staticStatus = errors.length > 0 ? 'fail' : warnings.length > 0 ? 'warn' : 'pass'
  checks.status = { staticStatus, errorCount: errors.length, warningCount: warnings.length }
  return { checks, errors, warnings, staticStatus }
}
