/**
 * 微信草稿只读核对内核（L3）。
 *
 * 边界（硬约束，写死在这里而不是靠调用者自觉）：
 *   - 不发起任何网络请求、不读取 .env / 凭据、不创建或修改草稿；
 *   - 只消费调用者显式给出的真实读回文件（draft/get 快照或浏览器读回 HTML）；
 *   - 没有真实读回时，用例状态一律 `untested`，只保留原始 HTML 基线摘要；
 *   - 证据输出前统一脱敏（URL / 草稿 ID / 凭据形态 / 本机用户路径）。
 *
 * 对照维度：组件结构 / 关键样式（内联声明多重集）/ 图片 / SVG·SMIL / 文本 /
 * 微信轮转导入依赖的 data-swx-* 属性 / 草稿元数据。
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parseHtml, validateHtml } from '../../../packages/validator/dist/index.js'
import { classifyCssProperty, parseStyleDeclarations } from '@stylewx/theme'

export const VERSION = 1
export const LAYER = 'wechat'
export const STATUSES = ['pass', 'warn', 'fail', 'untested']

const MAX_READBACK_BYTES = 16 * 1024 * 1024
const ALLOWED_READBACK_EXT = new Set(['.html', '.htm', '.json'])
const WECHAT_IMAGE_HOSTS = new Set(['mmbiz.qpic.cn', 'wx.qlogo.cn', 'mp.weixin.qq.com'])
const CRITICAL_STRUCTURE_TAGS = [
  'img',
  'image',
  'svg',
  'animate',
  'mp-common-clmusic',
  'mp-common-search',
  'mpvideo',
  'video',
  'iframe',
  'table',
  'tr',
  'td',
  'th',
  'pre',
  'code',
]
const SVG_SHAPE_TAGS = ['path', 'circle', 'rect', 'ellipse', 'line', 'polygon', 'polyline']
const REMOTE_PATTERN = /^(?:https?:|ftp:|data:|file:)/i

function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex')
}

function shortHash(value, length = 12) {
  return sha256(value).slice(0, length)
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function decodeBasicEntities(value) {
  return String(value ?? '')
    .replace(/&quot;|&#34;|&#x22;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
}

// ---------------------------------------------------------------- 脱敏

export function redactSensitive(value) {
  return String(value ?? '')
    .replace(/([?&](?:access_token|token|secret|key|pass_ticket|appsecret|app_secret)=)[^&\s"'<>]+/gi, '$1<redacted>')
    .replace(/\b(?:access_token|pass_ticket|appsecret|app_secret|secret|token|password)\s*[:=]\s*("?)[^\s"',;]+/gi, '<credential>')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>')
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '<phone>')
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '<openai-style-key>')
    .replace(/\bghp_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '<github-token>')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '<aws-key>')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '<private-key>')
    .replace(/wx\.qlogo\.cn\/(?:mmopen|mmhead|n)\/[A-Za-z0-9_-]{12,}/gi, '<account-avatar>')
    .replace(/\bv2_[A-Za-z0-9]{12,}@finder/gi, '<finder-id>')
    .replace(/[A-Za-z]:[\\/]Users[\\/][^\\/\s"']+/gi, '<local-user-path>')
    .replace(/\/(?:home|Users)\/[^/\s"']+/g, '/<local-user-path>')
}

export function redactDraftId(id) {
  if (id === undefined || id === null || String(id).trim() === '') return null
  return `sha256:${shortHash(String(id), 16)}`
}

export function redactUrl(raw) {
  const s = decodeBasicEntities(raw).trim().replace(/^["']|["']$/g, '')
  if (!s) return ''
  if (/^data:/i.test(s)) return `data:<redacted sha256:${shortHash(s)}>`
  if (s.startsWith('//')) {
    try {
      const u = new URL(`https:${s}`)
      return `//${u.host}/<path:${shortHash(`${u.pathname}${u.search}${u.hash}`)}>`
    } catch {
      return `<url:${shortHash(s)}>`
    }
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    try {
      const u = new URL(s)
      return `${u.protocol}//${u.host}/<path:${shortHash(`${u.pathname}${u.search}${u.hash}`)}>`
    } catch {
      return `<url:${shortHash(s)}>`
    }
  }
  return `<relative:${shortHash(s)}>`
}

function urlHost(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  try {
    return new URL(s.startsWith('//') ? `https:${s}` : s).hostname.toLowerCase()
  } catch {
    return ''
  }
}

export function redactCssValue(value) {
  let out = String(value ?? '')
  out = out.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, (_m, a, b, c) => {
    const raw = (a ?? b ?? c ?? '').trim()
    return `url(${redactUrl(raw)})`
  })
  out = redactSensitive(out)
  if (out.length > 180) out = `${out.slice(0, 80)}…<sha:${shortHash(value)}>`
  return out
}

function redactSnippet(value, max = 48) {
  const out = redactSensitive(String(value ?? '').replace(/\s+/g, ' ').trim())
  return out.length > max ? `${out.slice(0, max)}…` : out
}

function redactDisplayPath(filePath, baseDir, secrets = []) {
  const abs = resolve(filePath)
  const base = resolve(baseDir)
  const rel = relative(base, abs)
  let display
  if (rel && !rel.startsWith('..') && !isAbsolute(rel)) display = rel.split(sep).join('/')
  else display = basename(abs)
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret && display.includes(secret)) {
      display = display.split(secret).join(`draft-${shortHash(secret, 8)}`)
    }
  }
  // 文件名里若带不透明草稿 ID（长 base64/hex），只保留脱敏哈希
  const ext = extname(display)
  const stem = display.slice(0, display.length - ext.length)
  const safeStem = /^[A-Za-z0-9_-]{20,}$/.test(stem) ? `draft-${shortHash(stem, 8)}` : stem
  return `${safeStem}${ext}`
}

/** 证据落盘前做一次兜底扫描；命中任何未脱敏模式就地失败，而不是写出可疑 JSON。 */
export function assertRedacted(text) {
  const checks = [
    [/\b(?:access_token|pass_ticket|appsecret|app_secret)\b\s*[:=]/i, '疑似凭据字段'],
    [/[?&](?:access_token|pass_ticket|secret|key|appsecret)=/i, '疑似带凭据的查询串'],
    [/\bsk-[A-Za-z0-9_-]{20,}\b/, '疑似 OpenAI 风格密钥'],
    [/\bghp_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/, '疑似 GitHub token'],
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, '疑似私钥'],
    [/wx\.qlogo\.cn\/(?:mmopen|mmhead|n)\/[A-Za-z0-9_-]{20,}/i, '疑似账号头像直链'],
    [/\bv2_[A-Za-z0-9]{20,}@finder/i, '疑似视频号 ID'],
    [/[A-Za-z]:[\\/]+Users[\\/]+/i, '本机 Windows 用户目录路径'],
    [/(?:^|[^\w])\/(?:home|Users)\/[^/\s"']+\//, '本机 Unix 用户目录路径'],
  ]
  for (const [re, label] of checks) {
    if (re.test(text)) throw new Error(`证据脱敏兜底扫描失败：${label}`)
  }
}

function pathKey(filePath) {
  const abs = resolve(String(filePath))
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

/** 输出文件不得与样刊 HTML / manifest / 读回输入同路径，避免覆盖输入证据。 */
export function assertOutputPathNotInput(outputPath, inputPaths) {
  if (!outputPath) return
  const outKey = pathKey(outputPath)
  for (const input of inputPaths ?? []) {
    if (!input) continue
    if (pathKey(input) === outKey) {
      throw new Error(`输出路径不得覆盖样刊或读回输入：${basename(String(outputPath))}`)
    }
  }
}

// ---------------------------------------------------------------- HTML 分析

function camelKey(name) {
  return name.replace(/-([a-z0-9])/g, (_m, c) => c.toUpperCase())
}

function propVal(node, name) {
  const props = node?.properties ?? {}
  if (name in props) return props[name]
  const camel = camelKey(name)
  if (camel in props) return props[camel]
  return undefined
}

function strProp(node, name) {
  const value = propVal(node, name)
  if (value === undefined || value === null) return undefined
  if (Array.isArray(value)) return value.join(' ')
  return String(value)
}

function isElement(node) {
  return node?.type === 'element' && typeof node.tagName === 'string'
}

function walkHast(node, fn) {
  if (!node) return
  fn(node)
  for (const child of node.children ?? []) walkHast(child, fn)
}

function textOf(node) {
  if (node?.type === 'text') return node.value ?? ''
  if (node?.type === 'comment') return ''
  let out = ''
  for (const child of node?.children ?? []) out += textOf(child)
  return out
}

function normalizeText(value) {
  return String(value ?? '')
    .replace(/[\u200b\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeStyleValue(input) {
  let value = decodeBasicEntities(input).replace(/\s+/g, ' ').trim()
  value = value.replace(/\s*,\s*/g, ',')
  value = value.replace(/\s*!\s*important\b/gi, ' !important')
  value = value.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, (_m, a, b, c) => {
    const raw = (a ?? b ?? c ?? '').trim().replace(/\s+/g, '')
    return `url(${raw})`
  })
  return value
}

function declarationsOf(node) {
  const style = strProp(node, 'style') ?? ''
  if (!style.trim()) return []
  return parseStyleDeclarations(decodeBasicEntities(style))
    .map(({ property, value }) => ({
      property: String(property).trim().toLowerCase(),
      value: normalizeStyleValue(value),
    }))
    .filter((item) => item.property && item.value)
}

function cssUrlRelation(original, readback) {
  return urlRelation(original, readback)
}

function urlRelation(originalRaw, readbackRaw) {
  const original = decodeBasicEntities(originalRaw).trim()
  const readback = decodeBasicEntities(readbackRaw).trim()
  if (original === readback) return { relation: 'same', status: 'pass' }
  if (!readback) return { relation: 'missing-in-readback', status: 'fail' }
  if (!original) return { relation: 'added-in-readback', status: 'warn' }
  if (/^data:/i.test(original) || /^data:/i.test(readback)) {
    return { relation: original === readback ? 'same' : 'changed-data-uri', status: original === readback ? 'pass' : 'fail' }
  }
  const readHost = urlHost(readback)
  const origHost = urlHost(original)
  if (readHost && WECHAT_IMAGE_HOSTS.has(readHost)) {
    if (origHost && WECHAT_IMAGE_HOSTS.has(origHost)) {
      try {
        const o = new URL(original.startsWith('//') ? `https:${original}` : original)
        const r = new URL(readback.startsWith('//') ? `https:${readback}` : readback)
        if (o.hostname === r.hostname && o.pathname === r.pathname) {
          return { relation: 'same-resource-query-changed', status: 'warn' }
        }
      } catch {
        /* fall through to changed-wechat-url */
      }
      return { relation: 'changed-wechat-url', status: 'warn' }
    }
    return { relation: 'relocated-to-wechat', status: 'pass' }
  }
  return { relation: 'changed-unexpected', status: 'fail' }
}

function buildSubtreeProfile(rootNode) {
  const tagCounts = {}
  const styles = []
  const images = []
  const svgImages = []
  const svgs = []
  const markers = []
  const textParts = []
  const ids = []
  let styleAttrCount = 0
  let leafCount = 0

  walkHast(rootNode, (node) => {
    if (node.type === 'text') {
      textParts.push(node.value ?? '')
      return
    }
    if (!isElement(node)) return
    const tag = node.tagName.toLowerCase()
    tagCounts[tag] = (tagCounts[tag] ?? 0) + 1

    const styleStr = strProp(node, 'style')
    if (styleStr && styleStr.trim()) {
      styleAttrCount += 1
      styles.push(...declarationsOf(node))
    }
    const id = strProp(node, 'id')
    if (id !== undefined) ids.push(id)
    if (styleStr && /leaf\s*=/.test(styleStr)) leafCount += 1

    if (tag === 'img') {
      images.push({
        kind: 'img',
        src: decodeBasicEntities(strProp(node, 'src') ?? ''),
        hasSrc: Boolean(strProp(node, 'src')),
        alt: decodeBasicEntities(strProp(node, 'alt') ?? ''),
      })
    }
    if (tag === 'image') {
      const href = strProp(node, 'href') ?? strProp(node, 'xlink:href') ?? ''
      svgImages.push({ kind: 'svg-image', src: decodeBasicEntities(href), hasSrc: Boolean(href), alt: '' })
    }
    if (tag === 'svg') {
      const animates = []
      const imagesInSvg = []
      const shapes = []
      walkHast(node, (child) => {
        if (!isElement(child)) return
        const childTag = child.tagName.toLowerCase()
        if (childTag === 'animate') {
          animates.push({
            attributeName: strProp(child, 'attributeName') ?? '',
            valuesHash: shortHash(strProp(child, 'values') ?? ''),
            repeatCount: strProp(child, 'repeatCount') ?? '',
            dur: strProp(child, 'dur') ?? '',
          })
        }
        if (childTag === 'image') {
          imagesInSvg.push(decodeBasicEntities(strProp(child, 'href') ?? strProp(child, 'xlink:href') ?? ''))
        }
        if (SVG_SHAPE_TAGS.includes(childTag)) shapes.push(childTag)
      })
      svgs.push({
        viewBox: strProp(node, 'viewBox') ?? '',
        style: styleStr ? normalizeStyleValue(styleStr) : '',
        animates,
        images: imagesInSvg,
        shapes,
      })
    }

    const swx = strProp(node, 'data-swx')
    if (swx) markers.push(String(swx).trim())
    if (/leaf=/.test(node.properties?.raw ?? '')) leafCount += 1
  })

  // leaf 计数按原始 HTML 更可靠，逐个属性扫一遍会在上面的 walk 漏掉；调用方另算。
  const text = normalizeText(textParts.join(''))
  return {
    tagCounts,
    styleAttrCount,
    styles,
    images,
    svgImages,
    svgs,
    markers,
    ids,
    text,
    textLength: text.length,
    textSha256: sha256(text),
    leafFromHtml: leafCount,
  }
}

function styleSignature(styles) {
  return styles
    .map((item) => `${item.property}:${item.value}`)
    .sort()
    .join('\n')
}

export function analyzeHtml(html) {
  const text = String(html ?? '')
  const root = parseHtml(text)
  const components = []
  const tagCounts = {}

  walkHast(root, (node) => {
    if (!isElement(node)) return
    const tag = node.tagName.toLowerCase()
    tagCounts[tag] = (tagCounts[tag] ?? 0) + 1
    const swx = strProp(node, 'data-swx')
    if (swx) {
      const profile = buildSubtreeProfile(node)
      components.push({
        name: String(swx).trim(),
        tag,
        propsRaw: strProp(node, 'data-swx-props') ?? null,
        srcRaw: strProp(node, 'data-swx-src') ?? null,
        rootStyles: declarationsOf(node),
        profile,
      })
    }
  })

  const documentProfile = buildSubtreeProfile(root)
  documentProfile.tagCounts = { ...tagCounts }
  const validation = validateHtml(text)

  return {
    root,
    tagCounts,
    components,
    documentProfile,
    validation,
    leafCount: (text.match(/\bleaf=/g) ?? []).length,
    htmlSha256: sha256(text),
    htmlLength: text.length,
  }
}

function normalizeComponentName(name) {
  let out = String(name ?? '').trim()
  out = out.replace(/^:+/, '').trim()
  if (out.includes('/')) out = out.split('/').pop().trim()
  return out
}

export function selectTargets(analysis, component) {
  const wanted = normalizeComponentName(component)
  const matches = analysis.components.filter((item) => item.name.toLowerCase() === wanted.toLowerCase())
  if (matches.length > 0) return { mode: 'marker', targets: matches }
  if (!wanted) return { mode: 'document', targets: [{ name: '(document)', tag: null, profile: analysis.documentProfile, propsRaw: null, srcRaw: null, rootStyles: [] }] }
  return { mode: 'document', targets: [{ name: '(document)', tag: null, profile: analysis.documentProfile, propsRaw: null, srcRaw: null, rootStyles: [] }] }
}

// ---------------------------------------------------------------- 摘要（脱敏）

function summarizeProfile(profile) {
  const sortedTags = Object.fromEntries(Object.entries(profile.tagCounts).sort(([a], [b]) => a.localeCompare(b)))
  const allImages = [...profile.images, ...profile.svgImages]
  return {
    tagCounts: sortedTags,
    styleAttrCount: profile.styleAttrCount,
    styleDeclarationCount: profile.styles.length,
    styleSha256: shortHash(styleSignature(profile.styles), 16),
    markers: profile.markers,
    images: allImages.map((img, index) => ({
      index,
      kind: img.kind,
      alt: redactSnippet(img.alt, 32),
      host: urlHost(img.src) || '(relative-or-empty)',
      src: redactUrl(img.src),
    })),
    svg: {
      count: profile.svgs.length,
      animateCount: profile.svgs.reduce((sum, item) => sum + item.animates.length, 0),
      viewBoxes: profile.svgs.map((item) => item.viewBox),
      shapeCount: profile.svgs.reduce((sum, item) => sum + item.shapes.length, 0),
    },
    textLength: profile.textLength,
    textSha256: shortHash(profile.text, 16),
    idCount: profile.ids.length,
  }
}

function summarizeValidation(validation) {
  if (!validation) return null
  const bySeverity = { error: 0, warning: 0 }
  const rules = {}
  for (const issue of validation.issues ?? []) {
    if (issue.severity in bySeverity) bySeverity[issue.severity] += 1
    rules[issue.rule] = (rules[issue.rule] ?? 0) + 1
  }
  return { pass: Boolean(validation.pass), errors: bySeverity.error, warnings: bySeverity.warning, rules }
}

// ---------------------------------------------------------------- 对比

function multiset(values) {
  const map = new Map()
  for (const value of values) map.set(value, (map.get(value) ?? 0) + 1)
  return map
}

function compareStyleValue(property, original, readback) {
  if (original === readback) return { relation: 'same', status: 'pass' }
  const origUrls = extractCssUrls(original)
  const readUrls = extractCssUrls(readback)
  if (origUrls.length !== readUrls.length) return { relation: 'value-changed', status: 'fail' }
  if (origUrls.length === 0) return { relation: 'value-changed', status: 'fail' }
  const strippedOrig = replaceCssUrls(original, () => '*')
  const strippedRead = replaceCssUrls(readback, () => '*')
  if (strippedOrig !== strippedRead) return { relation: 'value-changed', status: 'fail' }
  let worst = 'pass'
  let relation = 'same'
  for (let i = 0; i < origUrls.length; i += 1) {
    const rel = cssUrlRelation(origUrls[i], readUrls[i])
    if (rel.status === 'fail') return { relation: rel.relation, status: 'fail' }
    if (rel.status === 'warn' && worst !== 'fail') { worst = 'warn'; relation = rel.relation }
    if (rel.status === 'pass' && worst === 'pass' && rel.relation !== 'same') relation = rel.relation
  }
  return { relation, status: worst, property }
}

function extractCssUrls(value) {
  const urls = []
  const re = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi
  let match
  while ((match = re.exec(value)) !== null) urls.push((match[1] ?? match[2] ?? match[3] ?? '').trim())
  return urls
}

function replaceCssUrls(value, replacer) {
  return value.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, (_m, a, b, c) => {
    const raw = (a ?? b ?? c ?? '').trim()
    return `url(${replacer(raw)})`
  })
}

function compareStyleSets(targetIndex, origStyles, readStyles) {
  const byPropOrig = new Map()
  const byPropRead = new Map()
  for (const decl of origStyles) {
    if (!byPropOrig.has(decl.property)) byPropOrig.set(decl.property, [])
    byPropOrig.get(decl.property).push(decl.value)
  }
  for (const decl of readStyles) {
    if (!byPropRead.has(decl.property)) byPropRead.set(decl.property, [])
    byPropRead.get(decl.property).push(decl.value)
  }
  const properties = new Set([...byPropOrig.keys(), ...byPropRead.keys()])
  const missing = []
  const extra = []
  const changed = []
  const expectedTransforms = []

  for (const property of [...properties].sort()) {
    const origValues = [...(byPropOrig.get(property) ?? [])]
    const readValues = [...(byPropRead.get(property) ?? [])]
    const tier = classifyCssProperty(property)

    // 先消掉完全相同的值（保持多重集语义）
    for (let i = origValues.length - 1; i >= 0; i -= 1) {
      const idx = readValues.indexOf(origValues[i])
      if (idx !== -1) {
        readValues.splice(idx, 1)
        origValues.splice(i, 1)
      }
    }
    if (origValues.length === 0 && readValues.length === 0) continue

    // 再配对 URL 搬迁 / 值改写
    for (let i = origValues.length - 1; i >= 0; i -= 1) {
      let matched = -1
      let comparison = null
      for (let j = 0; j < readValues.length; j += 1) {
        const candidate = compareStyleValue(property, origValues[i], readValues[j])
        if (candidate.status !== 'fail') {
          matched = j
          comparison = candidate
          break
        }
      }
      if (matched !== -1) {
        const readValue = readValues[matched]
        if (comparison.status === 'pass' && comparison.relation !== 'same') {
          expectedTransforms.push({
            targetIndex,
            property,
            relation: comparison.relation,
            originalValue: redactCssValue(origValues[i]),
            readbackValue: redactCssValue(readValue),
          })
        } else if (comparison.status === 'warn') {
          changed.push({
            targetIndex,
            property,
            tier,
            relation: comparison.relation,
            status: 'warn',
            originalValue: redactCssValue(origValues[i]),
            readbackValue: redactCssValue(readValue),
          })
        }
        readValues.splice(matched, 1)
        origValues.splice(i, 1)
      }
    }

    // 剩余同属性值：数量相同按位置配对成 changed；否则记 missing / extra
    if (origValues.length > 0 && readValues.length > 0) {
      const paired = Math.min(origValues.length, readValues.length)
      for (let i = 0; i < paired; i += 1) {
        changed.push({
          targetIndex,
          property,
          tier,
          relation: 'value-changed',
          status: tier === 'banned' ? 'warn' : 'fail',
          originalValue: redactCssValue(origValues[i]),
          readbackValue: redactCssValue(readValues[i]),
        })
      }
      origValues.splice(0, paired)
      readValues.splice(0, paired)
    }

    for (const value of origValues) {
      missing.push({
        targetIndex,
        property,
        tier,
        status: tier === 'banned' ? 'warn' : 'fail',
        reason: tier === 'banned' ? 'known-banned-property-dropped' : 'declaration-missing',
        originalValue: redactCssValue(value),
      })
    }
    for (const value of readValues) {
      extra.push({
        targetIndex,
        property,
        tier,
        status: 'warn',
        reason: 'declaration-added-in-readback',
        readbackValue: redactCssValue(value),
      })
    }
  }

  return { missing, extra, changed, expectedTransforms }
}

function aggregateStatus(items, { ignoreWarn = false } = {}) {
  let status = 'pass'
  for (const item of items) {
    if (item.status === 'fail') return 'fail'
    if (item.status === 'warn' && !ignoreWarn) status = 'warn'
  }
  return status
}

function compareStructure(origTarget, readTarget, original, readback) {
  const orig = origTarget.profile
  const read = readTarget.profile
  const failures = []
  const warnings = []
  const tagDiffs = []
  const allTags = new Set([...Object.keys(orig.tagCounts), ...Object.keys(read.tagCounts)])
  for (const tag of [...allTags].sort()) {
    const o = orig.tagCounts[tag] ?? 0
    const r = read.tagCounts[tag] ?? 0
    if (o === r) continue
    const diff = { tag, original: o, readback: r }
    tagDiffs.push(diff)
    if (CRITICAL_STRUCTURE_TAGS.includes(tag)) {
      if (r < o) failures.push({ rule: 'critical-tag-lost', ...diff })
      else warnings.push({ rule: 'critical-tag-added', ...diff })
    } else if (tag === 'section') {
      warnings.push({ rule: 'section-count-changed', ...diff })
    } else if (r < o) {
      warnings.push({ rule: 'tag-lost', ...diff })
    } else {
      warnings.push({ rule: 'tag-added', ...diff })
    }
  }

  const origMarkers = orig.markers
  const readMarkers = read.markers
  const origMarkerCounts = multiset(origMarkers)
  const readMarkerCounts = multiset(readMarkers)
  for (const [marker, count] of origMarkerCounts) {
    const got = readMarkerCounts.get(marker) ?? 0
    if (got < count) failures.push({ rule: 'component-marker-lost', marker, original: count, readback: got })
  }
  for (const [marker, count] of readMarkerCounts) {
    const expected = origMarkerCounts.get(marker) ?? 0
    if (count > expected) warnings.push({ rule: 'component-marker-added', marker, original: expected, readback: count })
  }
  if (
    failures.length === 0 &&
    origMarkers.length === readMarkers.length &&
    origMarkers.some((marker, index) => marker !== readMarkers[index])
  ) {
    warnings.push({ rule: 'component-marker-order-changed' })
  }

  if (origTarget.tag && readTarget.tag && origTarget.tag !== readTarget.tag) {
    failures.push({ rule: 'root-tag-changed', original: origTarget.tag, readback: readTarget.tag })
  }

  if (origTarget.propsRaw !== null) {
    if (readTarget.propsRaw === null) failures.push({ rule: 'swx-props-missing' })
    else if (origTarget.propsRaw.trim() !== readTarget.propsRaw.trim()) {
      const changedKeys = diffPropKeys(origTarget.propsRaw, readTarget.propsRaw)
      failures.push({ rule: 'swx-props-changed', changedKeys })
    }
  } else if (readTarget.propsRaw !== null) {
    warnings.push({ rule: 'swx-props-added' })
  }
  if (origTarget.srcRaw !== null) {
    if (readTarget.srcRaw === null) failures.push({ rule: 'swx-src-missing' })
    else if (normalizeText(origTarget.srcRaw) !== normalizeText(readTarget.srcRaw)) {
      failures.push({
        rule: 'swx-src-changed',
        originalSha256: shortHash(origTarget.srcRaw, 16),
        readbackSha256: shortHash(readTarget.srcRaw, 16),
      })
    }
  } else if (readTarget.srcRaw !== null) {
    warnings.push({ rule: 'swx-src-added' })
  }

  if (orig.ids.length > 0 && read.ids.length < orig.ids.length) {
    warnings.push({ rule: 'id-attribute-stripped-known', original: orig.ids.length, readback: read.ids.length })
  }

  const status = failures.length > 0 ? 'fail' : warnings.length > 0 ? 'warn' : 'pass'
  return {
    name: 'structure',
    status,
    detail: {
      tagDiffs,
      originalMarkers: origMarkers,
      readbackMarkers: readMarkers,
      idCounts: { original: orig.ids.length, readback: read.ids.length },
      leafCounts: { original: original.leafCount, readback: readback.leafCount },
    },
    failures,
    warnings,
  }
}

function diffPropKeys(a, b) {
  const parse = (raw) => {
    try {
      return new URLSearchParams(raw)
    } catch {
      return new URLSearchParams()
    }
  }
  const left = parse(a)
  const right = parse(b)
  const keys = new Set([...left.keys(), ...right.keys()])
  const changed = []
  for (const key of [...keys].sort()) {
    const lv = left.get(key)
    const rv = right.get(key)
    if (lv !== rv) changed.push(key)
  }
  return changed
}

function compareImages(origTarget, readTarget) {
  const origImages = [...origTarget.profile.images, ...origTarget.profile.svgImages]
  const readImages = [...readTarget.profile.images, ...readTarget.profile.svgImages]
  const failures = []
  const warnings = []
  const items = []
  const expectedTransforms = []

  if (origImages.length !== readImages.length) {
    failures.push({ rule: 'image-count-mismatch', original: origImages.length, readback: readImages.length })
  }
  const count = Math.min(origImages.length, readImages.length)
  for (let i = 0; i < count; i += 1) {
    const o = origImages[i]
    const r = readImages[i]
    const entry = {
      index: i,
      kind: o.kind,
      alt: { original: redactSnippet(o.alt, 32), readback: redactSnippet(r.alt, 32) },
      original: { host: urlHost(o.src) || '(relative-or-empty)', src: redactUrl(o.src) },
      readback: { host: urlHost(r.src) || '(relative-or-empty)', src: redactUrl(r.src) },
    }
    if (o.alt !== r.alt) warnings.push({ rule: 'image-alt-changed', index: i })
    if (o.hasSrc && !r.hasSrc) failures.push({ rule: 'image-src-missing', index: i, kind: o.kind })
    else {
      const rel = urlRelation(o.src, r.src)
      entry.relation = rel.relation
      if (rel.status === 'fail') failures.push({ rule: 'image-src-changed', index: i, kind: o.kind, relation: rel.relation })
      else if (rel.status === 'warn') warnings.push({ rule: `image-${rel.relation}`, index: i, kind: o.kind })
      else if (rel.relation === 'relocated-to-wechat') {
        expectedTransforms.push({ index: i, kind: o.kind, relation: rel.relation, host: urlHost(r.src) })
      }
    }
    items.push(entry)
  }

  const status = failures.length > 0 ? 'fail' : warnings.length > 0 ? 'warn' : 'pass'
  return { name: 'images', status, detail: { counts: { original: origImages.length, readback: readImages.length }, items, expectedTransforms }, failures, warnings }
}

function compareSvg(origTarget, readTarget) {
  const orig = origTarget.profile.svgs
  const read = readTarget.profile.svgs
  const failures = []
  const warnings = []
  const origAnimates = orig.flatMap((item) => item.animates)
  const readAnimates = read.flatMap((item) => item.animates)
  const origShapes = orig.flatMap((item) => item.shapes)
  const readShapes = read.flatMap((item) => item.shapes)

  if (orig.length !== read.length) failures.push({ rule: 'svg-count-mismatch', original: orig.length, readback: read.length })
  if (origAnimates.length !== readAnimates.length) {
    failures.push({ rule: 'smil-animate-count-mismatch', original: origAnimates.length, readback: readAnimates.length })
  }
  if (origShapes.length > readShapes.length) {
    failures.push({ rule: 'svg-shape-count-decreased', original: origShapes.length, readback: readShapes.length })
  } else if (origShapes.length < readShapes.length) {
    warnings.push({ rule: 'svg-shape-count-increased', original: origShapes.length, readback: readShapes.length })
  }
  for (let i = 0; i < Math.min(orig.length, read.length); i += 1) {
    if (orig[i].viewBox !== read[i].viewBox) {
      failures.push({ rule: 'svg-viewbox-changed', index: i, original: orig[i].viewBox || '(empty)', readback: read[i].viewBox || '(empty)' })
    }
    const origNames = orig[i].animates.map((a) => a.attributeName)
    const readNames = read[i].animates.map((a) => a.attributeName)
    if (origNames.join('|') !== readNames.join('|')) {
      failures.push({ rule: 'smil-attribute-name-changed', index: i, original: origNames, readback: readNames })
    }
    for (let j = 0; j < Math.min(orig[i].animates.length, read[i].animates.length); j += 1) {
      const a = orig[i].animates[j]
      const b = read[i].animates[j]
      if (a.valuesHash !== b.valuesHash) {
        warnings.push({ rule: 'smil-values-hash-changed', svgIndex: i, animateIndex: j, original: a.valuesHash, readback: b.valuesHash })
      }
      if (a.repeatCount !== b.repeatCount) {
        warnings.push({ rule: 'smil-repeatcount-changed', svgIndex: i, animateIndex: j, original: redactSnippet(a.repeatCount, 24), readback: redactSnippet(b.repeatCount, 24) })
      }
      if (a.dur !== b.dur) {
        warnings.push({ rule: 'smil-dur-changed', svgIndex: i, animateIndex: j, original: redactSnippet(a.dur, 24), readback: redactSnippet(b.dur, 24) })
      }
    }
  }

  const status = failures.length > 0 ? 'fail' : warnings.length > 0 ? 'warn' : 'pass'
  return {
    name: 'svg',
    status,
    detail: {
      counts: {
        svg: { original: orig.length, readback: read.length },
        animate: { original: origAnimates.length, readback: readAnimates.length },
        shapes: { original: origShapes.length, readback: readShapes.length },
      },
    },
    failures,
    warnings,
  }
}

function compareText(origTarget, readTarget) {
  const orig = origTarget.profile
  const read = readTarget.profile
  const failures = []
  const warnings = []
  let status = 'pass'
  if (orig.textSha256 !== read.textSha256) {
    if (orig.textLength === 0) {
      if (read.textLength > 0) {
        warnings.push({ rule: 'text-added-in-readback' })
        status = 'warn'
      }
    } else if (read.text.includes(orig.text)) {
      warnings.push({ rule: 'extra-text-in-readback', originalLength: orig.textLength, readbackLength: read.textLength })
      status = 'warn'
    } else if (orig.text.includes(read.text)) {
      failures.push({ rule: 'text-truncated', originalLength: orig.textLength, readbackLength: read.textLength })
      status = 'fail'
    } else {
      failures.push({ rule: 'text-changed', originalLength: orig.textLength, readbackLength: read.textLength })
      status = 'fail'
    }
  }
  return {
    name: 'text',
    status,
    detail: {
      originalLength: orig.textLength,
      readbackLength: read.textLength,
      originalSha256: shortHash(orig.text, 16),
      readbackSha256: shortHash(read.text, 16),
    },
    failures,
    warnings,
  }
}

function compareMetadata(originalHtml, readback, options, caseDef) {
  const failures = []
  const warnings = []
  const requestedDraftId = options.draftId ?? caseDef.draftId ?? null
  const readDraftId = readback.meta?.draftId ?? null
  let draftIdMatch = 'not-requested'
  if (requestedDraftId) {
    if (readDraftId) {
      if (String(readDraftId) === String(requestedDraftId)) draftIdMatch = 'matched'
      else {
        draftIdMatch = 'mismatch'
        failures.push({
          rule: 'draft-id-mismatch',
          requested: redactDraftId(requestedDraftId),
          readback: redactDraftId(readDraftId),
        })
      }
    } else if (readback.meta?.matchedBy === 'filename' || readback.meta?.matchedBy === 'draft-id-filename') {
      draftIdMatch = 'matched-by-filename'
    } else {
      draftIdMatch = 'unverified'
      warnings.push({ rule: 'draft-id-not-declared-in-readback' })
    }
  } else if (readDraftId) {
    draftIdMatch = 'readback-declares-draft-id'
  }

  let titleMatch = 'not-compared'
  const readTitle = readback.meta?.title ? normalizeText(readback.meta.title) : ''
  const expectedTitle = normalizeText(caseDef.title)
  if (readTitle && expectedTitle) {
    if (readTitle === expectedTitle) titleMatch = 'matched'
    else {
      titleMatch = 'mismatch'
      warnings.push({ rule: 'readback-title-mismatch' })
    }
  } else if (readTitle && !expectedTitle) {
    titleMatch = 'readback-title-only'
  }

  if ((readback.meta?.newsItems ?? 0) > 1) warnings.push({ rule: 'multiple-news-items', count: readback.meta.newsItems })
  const leafCount = (readback.content.match(/\bleaf=/g) ?? []).length
  if (readback.meta?.draftId) {
    // 草稿 ID 只保留脱敏哈希
  }

  const status = failures.length > 0 ? 'fail' : warnings.length > 0 ? 'warn' : 'pass'
  return {
    name: 'metadata',
    status,
    detail: {
      format: readback.meta?.format ?? 'html',
      sourceSha256: shortHash(readback.content, 16),
      draftIdRequested: redactDraftId(requestedDraftId),
      draftIdReadback: redactDraftId(readDraftId),
      draftIdMatch,
      titleMatch,
      readbackTitle: readTitle ? redactSnippet(readTitle, 40) : null,
      leafCount,
      fetchedAt: readback.meta?.fetchedAt ? redactSnippet(readback.meta.fetchedAt, 32) : null,
      declaredSource: readback.meta?.source ? redactSnippet(readback.meta.source, 32) : null,
      originalHtmlSha256: shortHash(originalHtml, 16),
    },
    failures,
    warnings,
  }
}

/** 对比一对 HTML：原始样刊 HTML 与真实读回 HTML。 */
export function compareHtml({ originalHtml, readback, component, title, options = {}, caseDef = {} }) {
  const originalAnalysis = analyzeHtml(originalHtml)
  const readbackAnalysis = analyzeHtml(readback.content)
  const originalTargets = selectTargets(originalAnalysis, component)
  const readbackTargets = selectTargets(readbackAnalysis, component)

  const checks = []
  const structuralFailures = []
  const structuralWarnings = []
  const originalMode = originalTargets.mode
  const readbackMode = readbackTargets.mode

  let readbackTargetList = readbackTargets.targets
  if (originalMode === 'marker') {
    if (readbackMode !== 'marker' || readbackTargetList.length !== originalTargets.targets.length) {
      structuralFailures.push({
        rule: 'component-target-missing',
        component: normalizeComponentName(component),
        originalTargets: originalTargets.targets.length,
        readbackTargets: readbackMode === 'marker' ? readbackTargetList.length : 0,
      })
      // 仍用文档级剖面补齐可比较部分，但结构已失败
      readbackTargetList = originalTargets.targets.map(() => ({
        name: '(document)',
        tag: null,
        profile: readbackAnalysis.documentProfile,
        propsRaw: null,
        srcRaw: null,
        rootStyles: [],
      }))
    }
  }

  const pairCount = Math.min(originalTargets.targets.length, readbackTargetList.length)
  for (let i = 0; i < pairCount; i += 1) {
    const origTarget = originalTargets.targets[i]
    const readTarget = readbackTargetList[i]
    const structure = compareStructure(origTarget, readTarget, originalAnalysis, readbackAnalysis)
    if (i === 0) {
      structure.failures.push(...structuralFailures)
      structure.warnings.push(...structuralWarnings)
      structure.status = structure.failures.length > 0 ? 'fail' : structure.warnings.length > 0 ? 'warn' : 'pass'
    }
    const styles = compareStyleSets(i, origTarget.profile.styles, readTarget.profile.styles)
    const styleItems = [...styles.missing, ...styles.extra, ...styles.changed]
    const styleStatus = aggregateStatus(styleItems)
    const images = compareImages(origTarget, readTarget)
    const svg = compareSvg(origTarget, readTarget)
    const text = compareText(origTarget, readTarget)
    if (i === 0) {
      checks.push(structure, {
        name: 'styles',
        status: styleStatus,
        detail: {
          originalDeclarationCount: origTarget.profile.styles.length,
          readbackDeclarationCount: readTarget.profile.styles.length,
          expectedTransforms: styles.expectedTransforms,
          missing: styles.missing,
          extra: styles.extra,
          changed: styles.changed,
        },
      }, images, svg, text)
    } else {
      // 多实例组件：把后续实例的失败挂到首条同名检查上，避免丢失
      const append = (name, item) => {
        const existing = checks.find((c) => c.name === name)
        if (!existing) { checks.push(item); return }
        if (item.status === 'fail' || (item.status === 'warn' && existing.status === 'pass')) existing.status = item.status
        if (item.failures?.length) existing.failures = [...(existing.failures ?? []), ...item.failures.map((x) => ({ ...x, targetIndex: i }))]
        if (item.warnings?.length) existing.warnings = [...(existing.warnings ?? []), ...item.warnings.map((x) => ({ ...x, targetIndex: i }))]
        if (item.name === 'styles') {
          existing.detail.missing.push(...styles.missing)
          existing.detail.extra.push(...styles.extra)
          existing.detail.changed.push(...styles.changed)
          existing.detail.expectedTransforms.push(...styles.expectedTransforms)
        } else {
          existing.detail = existing.detail ?? {}
          existing.detail.multiTarget = (existing.detail.multiTarget ?? 1) + 1
        }
      }
      append('structure', structure)
      append('styles', { name: 'styles', status: styleStatus, failures: styleItems.filter((x) => x.status === 'fail'), warnings: styleItems.filter((x) => x.status === 'warn'), detail: {} })
      append('images', images)
      append('svg', svg)
      append('text', text)
    }
  }

  const metadata = compareMetadata(originalHtml, readback, options, { ...caseDef, title })
  checks.push(metadata)

  const status = checks.some((c) => c.status === 'fail') ? 'fail' : checks.some((c) => c.status === 'warn') ? 'warn' : 'pass'
  return {
    status,
    checks,
    targetMode: { original: originalMode, readback: readbackMode },
    baseline: {
      original: summarizeProfile(originalTargets.targets[0]?.profile ?? originalAnalysis.documentProfile),
      originalValidation: summarizeValidation(originalAnalysis.validation),
      readbackValidation: summarizeValidation(readbackAnalysis.validation),
      readback: summarizeProfile(readbackTargetList[0]?.profile ?? readbackAnalysis.documentProfile),
    },
  }
}

// ---------------------------------------------------------------- manifest / readback 载入

export function loadManifest(dir, manifestPath = join(dir, 'manifest.json')) {
  const absManifest = resolve(manifestPath)
  if (!existsSync(absManifest)) throw new Error(`找不到 manifest.json：${manifestPath}`)
  let parsed
  try {
    parsed = JSON.parse(readFileSync(absManifest, 'utf8'))
  } catch (error) {
    throw new Error(`manifest.json 不是合法 JSON：${error.message}`)
  }
  if (!isObject(parsed)) throw new Error('manifest.json 顶层必须是对象')
  if (parsed.version !== 1) throw new Error(`manifest.json version 必须为 1，实际为 ${JSON.stringify(parsed.version)}`)
  if (!Array.isArray(parsed.cases)) throw new Error('manifest.json cases 必须是数组')
  const seen = new Set()
  const cases = parsed.cases.map((raw, index) => {
    if (!isObject(raw)) throw new Error(`manifest cases[${index}] 必须是对象`)
    const { id, component, title, html, staticStatus } = raw
    for (const [key, value] of Object.entries({ id, component, title, html, staticStatus })) {
      if (typeof value !== 'string') throw new Error(`manifest cases[${index}].${key} 必须是字符串`)
    }
    if (!id.trim()) throw new Error(`manifest cases[${index}].id 不能为空`)
    if (seen.has(id)) throw new Error(`manifest cases 中 id 重复：${id}`)
    seen.add(id)
    if (!STATUSES.includes(staticStatus)) throw new Error(`manifest cases[${index}].staticStatus 非法：${staticStatus}`)
    if (/^[a-z][a-z0-9+.-]*:/i.test(html) && !/^[A-Za-z]:[\\/]/.test(html)) throw new Error(`manifest cases[${index}].html 不能是远程地址`)
    const absHtml = resolve(dir, html)
    const rel = relative(resolve(dir), absHtml)
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`manifest cases[${index}].html 越出 DIR：${html}`)
    return {
      id,
      component,
      title,
      html,
      htmlPath: absHtml,
      staticStatus,
      draftId: typeof raw.draftId === 'string' ? raw.draftId : null,
      readback: typeof raw.readback === 'string' ? raw.readback : null,
    }
  })
  return { absPath: absManifest, cases }
}

function assertLocalReadbackPath(filePath, label = '读回文件') {
  if (typeof filePath !== 'string' || !filePath.trim()) throw new Error(`${label}路径不能为空`)
  const value = filePath.trim()
  if (REMOTE_PATTERN.test(value)) throw new Error(`${label}必须是本地文件（禁止远程/URL 读回）：${value}`)
  const base = basename(value)
  if (base === '.env' || base.startsWith('.env.')) throw new Error(`${label}拒绝读取凭据/环境文件：${base}`)
  const ext = extname(value).toLowerCase()
  if (!ALLOWED_READBACK_EXT.has(ext)) throw new Error(`${label}扩展名必须是 .html/.htm/.json：${base}`)
}

function pickFirstString(obj, keys) {
  for (const key of keys) {
    if (typeof obj?.[key] === 'string' && obj[key].trim()) return obj[key].trim()
  }
  return null
}

function extractJsonReadback(parsed, expectedKey = null) {
  let root = parsed
  if (Array.isArray(root)) root = root[0]
  if (!isObject(root)) throw new Error('读回 JSON 顶层必须是对象或对象数组')
  if (expectedKey && isObject(root[expectedKey])) root = root[expectedKey]

  const outer = root
  let inner = root
  let newsItems = 0
  const visit = (obj, depth) => {
    if (!isObject(obj) || depth > 6) return null
    const news = obj.news_item ?? obj.newsItem
    if (Array.isArray(news) && news.length > 0) {
      newsItems = news.length
      return visit(news[0], depth + 1) ?? {}
    }
    for (const key of ['content', 'html', 'readbackHtml', 'readback_html', 'body', 'readback']) {
      if (typeof obj[key] === 'string') return { content: obj[key], holder: obj }
    }
    for (const key of ['data', 'result', 'draft', 'item', 'response']) {
      if (isObject(obj[key])) {
        const found = visit(obj[key], depth + 1)
        if (found) return found
      }
    }
    return null
  }
  const found = visit(inner, 0)
  if (!found || typeof found.content !== 'string') throw new Error('读回 JSON 未包含 content/html 正文字段')
  if (found.holder) inner = found.holder

  const collect = (key) => pickFirstString(inner, [key]) ?? pickFirstString(outer, [key])
  return {
    content: found.content,
    meta: {
      format: 'json',
      draftId: collect('draftId') ?? collect('draft_id') ?? collect('media_id') ?? collect('mediaId') ?? collect('appmsgid') ?? collect('appMsgId'),
      title: collect('title'),
      fetchedAt: collect('fetchedAt') ?? collect('fetched_at') ?? collect('at') ?? collect('time'),
      source: collect('source') ?? collect('channel') ?? collect('via'),
      newsItems,
    },
  }
}

export function loadReadbackFile(filePath, { expectedKey = null, baseDir = null } = {}) {
  assertLocalReadbackPath(String(filePath))
  const abs = resolve(filePath)
  if (!existsSync(abs)) throw new Error(`读回文件不存在：${redactDisplayPath(abs, baseDir ?? dirname(abs))}`)
  const stat = statSync(abs)
  if (!stat.isFile()) throw new Error(`读回路径不是普通文件：${redactDisplayPath(abs, baseDir ?? dirname(abs))}`)
  if (stat.size > MAX_READBACK_BYTES) throw new Error(`读回文件超过 ${MAX_READBACK_BYTES} 字节上限`)
  const raw = readFileSync(abs, 'utf8')
  const ext = extname(abs).toLowerCase()
  if (ext === '.json') {
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      throw new Error(`读回 JSON 解析失败：${error.message}`)
    }
    const extracted = extractJsonReadback(parsed, expectedKey)
    return { ...extracted, path: abs, matchedBy: 'explicit-file' }
  }
  return { content: raw, meta: { format: ext.slice(1), newsItems: 0 }, path: abs, matchedBy: 'explicit-file' }
}

export function loadReadbackMap(mapPath, { baseDir = null } = {}) {
  const rawMapPath = String(mapPath)
  if (REMOTE_PATTERN.test(rawMapPath.trim())) throw new Error(`readback map 必须是本地文件（禁止远程/URL）：${rawMapPath}`)
  if (basename(rawMapPath) === '.env' || basename(rawMapPath).startsWith('.env.')) throw new Error('readback map 拒绝读取凭据/环境文件')
  const abs = resolve(mapPath)
  if (extname(abs).toLowerCase() !== '.json') throw new Error('readback map 必须是 .json 文件')
  if (!existsSync(abs)) throw new Error(`readback map 不存在：${redactDisplayPath(abs, baseDir ?? dirname(abs))}`)
  let parsed
  try {
    parsed = JSON.parse(readFileSync(abs, 'utf8'))
  } catch (error) {
    throw new Error(`readback map JSON 解析失败：${error.message}`)
  }
  const mapDir = dirname(abs)
  const entries = new Map()
  let list = null
  if (Array.isArray(parsed)) list = parsed
  else if (isObject(parsed) && Array.isArray(parsed.cases)) list = parsed.cases
  else if (isObject(parsed) && Array.isArray(parsed.readbacks)) list = parsed.readbacks
  else if (isObject(parsed)) {
    for (const [key, value] of Object.entries(parsed)) {
      if (isObject(value) && !('file' in value) && !('path' in value) && !('readback' in value) && !('html' in value)) continue
      entries.set(key, value)
    }
  }
  if (list) {
    for (const item of list) {
      if (!isObject(item)) throw new Error('readback map 条目必须是对象')
      const key = item.id ?? item.caseId ?? item.case ?? item.draftId ?? item.draft_id
      if (typeof key !== 'string' || !key.trim()) throw new Error('readback map 条目缺少 id/caseId/draftId')
      entries.set(key.trim(), item)
    }
  }
  if (entries.size === 0) throw new Error('readback map 为空或格式不可识别')

  const normalizeEntry = (value, key) => {
    if (typeof value === 'string') return { file: resolve(mapDir, value), draftId: null, matchedBy: 'map' }
    if (!isObject(value)) throw new Error(`readback map 条目格式非法：${key}`)
    const file = value.file ?? value.path ?? value.readback ?? value.html ?? value.readbackHtml
    if (typeof file !== 'string' || !file.trim()) throw new Error(`readback map 条目缺少 file/path：${key}`)
    return {
      file: resolve(mapDir, file),
      draftId: typeof value.draftId === 'string' ? value.draftId : typeof value.draft_id === 'string' ? value.draft_id : null,
      matchedBy: 'map',
    }
  }
  const byKey = new Map()
  for (const [key, value] of entries) byKey.set(key, normalizeEntry(value, key))
  return { path: abs, byKey, baseDir: mapDir }
}

function filenameMatchesDraftId(filePath, draftId) {
  if (!draftId) return false
  const base = basename(filePath)
  const stem = base.slice(0, base.length - extname(base).length)
  return stem === draftId || stem === `${draftId}.readback`
}

function resolveReadbackCandidate(filePath, { baseDir, expectedDraftId, explicitDraftId }) {
  assertLocalReadbackPath(filePath)
  const abs = resolve(filePath)
  if (!existsSync(abs)) throw new Error(`读回文件不存在：${redactDisplayPath(abs, baseDir)}`)
  return {
    file: abs,
    baseDir,
    expectedDraftId: explicitDraftId ?? expectedDraftId,
  }
}

export function resolveReadbackForCase(caseDef, options, caches) {
  const baseDir = options.layerDir ?? options.dir
  // 1) 显式 map 优先（先按 case id，再按 draft id）
  if (options.readbackMap) {
    const map = caches.map ?? (caches.map = loadReadbackMap(options.readbackMap, { baseDir: options.dir }))
    const entry = map.byKey.get(caseDef.id) ?? (options.draftId ? map.byKey.get(options.draftId) : null) ?? (caseDef.draftId ? map.byKey.get(caseDef.draftId) : null)
    if (entry) {
      const abs = resolve(map.baseDir, entry.file)
      assertLocalReadbackPath(abs)
      if (!existsSync(abs)) throw new Error(`readback map 指向的文件不存在：${redactDisplayPath(abs, baseDir)}`)
      return {
        path: abs,
        matchedBy: entry.matchedBy,
        declaredDraftId: entry.draftId,
      }
    }
  }
  // 2) 单文件读回：同一份草稿快照按组件逐个比对
  if (options.readback) {
    const abs = resolve(options.readback)
    assertLocalReadbackPath(abs)
    if (!existsSync(abs)) throw new Error(`读回文件不存在：${redactDisplayPath(abs, baseDir)}`)
    const draftId = options.draftId ?? caseDef.draftId ?? null
    const filenameMatched = Boolean(draftId && filenameMatchesDraftId(abs, draftId))
    return {
      path: abs,
      matchedBy: filenameMatched ? 'draft-id-filename' : 'single-file',
      declaredDraftId: filenameMatched ? draftId : null,
    }
  }
  // 3) 目录约定：<case-id>.{html,json} → <draft-id>.{html,json}（共享快照）
  if (options.readbackDir) {
    const dir = resolve(options.readbackDir)
    if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`readback 目录不存在：${redactDisplayPath(dir, baseDir)}`)
    const names = readdirSync(dir)
    const pick = (stem) => {
      const candidates = [
        `${stem}.json`,
        `${stem}.html`,
        `${stem}.htm`,
        `${stem}.readback.json`,
        `${stem}.readback.html`,
        `${stem}.readback.htm`,
      ].filter((name) => names.includes(name))
      if (candidates.length > 1) throw new Error(`case ${stem} 的读回文件不唯一：${candidates.join(', ')}（请用 readback map 明确指定）`)
      return candidates.length === 1 ? join(dir, candidates[0]) : null
    }
    const perCase = pick(caseDef.id)
    if (perCase) return { path: perCase, matchedBy: 'case-id-filename', declaredDraftId: null }
    const draftIds = [options.draftId, caseDef.draftId].filter(Boolean)
    for (const draftId of draftIds) {
      const shared = pick(draftId)
      if (shared) return { path: shared, matchedBy: 'draft-id-filename', declaredDraftId: draftId }
    }
  }
  // 4) manifest 自带 readback 路径
  if (caseDef.readback) {
    const abs = resolve(options.dir, caseDef.readback)
    const rel = relative(resolve(options.dir), abs)
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`case ${caseDef.id} 的 readback 越出 DIR`)
    assertLocalReadbackPath(abs)
    if (existsSync(abs)) return { path: abs, matchedBy: 'manifest-field', declaredDraftId: null }
  }
  return null
}

function untestedResult(caseDef, originalAnalysis, originalHtml, reason) {
  const targets = selectTargets(originalAnalysis, caseDef.component)
  return {
    id: caseDef.id,
    component: caseDef.component,
    title: caseDef.title,
    staticStatus: caseDef.staticStatus,
    status: 'untested',
    readback: { present: false, reason },
    targetMode: targets.mode,
    checks: [
      {
        name: 'readback',
        status: 'untested',
        detail: { reason, note: '没有真实微信读回（draft/get 或浏览器读回文件）；不访问微信、不读取凭据。' },
      },
    ],
    baseline: {
      original: summarizeProfile(targets.targets[0]?.profile ?? originalAnalysis.documentProfile),
      originalValidation: summarizeValidation(originalAnalysis.validation),
      originalHtmlSha256: shortHash(originalHtml, 16),
    },
    limitations: ['缺少真实微信读回文件；微信侧样式 / 图片 / 结构未验，仅保留原始 HTML 基线。'],
  }
}

export function evaluateCase(caseDef, options, caches = {}) {
  if (!existsSync(caseDef.htmlPath)) {
    return {
      id: caseDef.id,
      component: caseDef.component,
      title: caseDef.title,
      staticStatus: caseDef.staticStatus,
      status: 'fail',
      readback: { present: false },
      checks: [{ name: 'original-html', status: 'fail', detail: { reason: 'original-html-missing', html: caseDef.html } }],
      limitations: ['manifest 指向的原始 HTML 文件不存在，无法核对。'],
    }
  }
  const originalHtml = readFileSync(caseDef.htmlPath, 'utf8')
  const originalAnalysis = analyzeHtml(originalHtml)

  let spec = null
  try {
    spec = resolveReadbackForCase(caseDef, options, caches)
  } catch (error) {
    return {
      id: caseDef.id,
      component: caseDef.component,
      title: caseDef.title,
      staticStatus: caseDef.staticStatus,
      status: 'fail',
      readback: { present: false },
      checks: [{ name: 'readback-input', status: 'fail', detail: { reason: 'invalid-readback-input', message: redactSensitivityMessage(error) } }],
      limitations: ['读回文件输入非法，未执行对照。'],
    }
  }
  if (!spec) {
    const reason = options.draftId ? 'no-real-readback-for-draft-id' : 'no-real-readback'
    return untestedResult(caseDef, originalAnalysis, originalHtml, reason)
  }

  let readback
  try {
    const cacheKey = `${spec.path}::${caseDef.id}`
    if (caches.readbacks?.has(cacheKey)) readback = caches.readbacks.get(cacheKey)
    else {
      readback = loadReadbackFile(spec.path, { expectedKey: caseDef.id, baseDir: options.layerDir ?? options.dir })
      const matchedBy = spec.matchedBy ?? readback.matchedBy ?? 'explicit-file'
      readback.matchedBy = matchedBy
      readback.meta.matchedBy = matchedBy
      if (!caches.readbacks) caches.readbacks = new Map()
      caches.readbacks.set(cacheKey, readback)
      if (!caches.draftIds) caches.draftIds = new Set()
      for (const id of [options.draftId, caseDef.draftId, readback.meta.draftId, spec.declaredDraftId]) {
        if (typeof id === 'string' && id) caches.draftIds.add(id)
      }
    }
  } catch (error) {
    return {
      id: caseDef.id,
      component: caseDef.component,
      title: caseDef.title,
      staticStatus: caseDef.staticStatus,
      status: 'fail',
      readback: {
        present: false,
        source: redactDisplayPath(spec.path, options.layerDir ?? options.dir, [options.draftId, caseDef.draftId]),
      },
      checks: [{ name: 'readback-input', status: 'fail', detail: { reason: 'readback-unreadable', message: redactSensitivityMessage(error) } }],
      limitations: ['读回文件无法解析或不可读，未执行对照。'],
    }
  }

  let compared
  try {
    compared = compareHtml({
      originalHtml,
      readback,
      component: caseDef.component,
      title: caseDef.title,
      options,
      caseDef,
    })
  } catch (error) {
    return {
      id: caseDef.id,
      component: caseDef.component,
      title: caseDef.title,
      staticStatus: caseDef.staticStatus,
      status: 'fail',
      readback: {
        present: true,
        source: redactDisplayPath(spec.path, options.layerDir ?? options.dir, [options.draftId, caseDef.draftId, readback.meta.draftId]),
      },
      checks: [{ name: 'compare', status: 'fail', detail: { reason: 'compare-error', message: redactSensitivityMessage(error) } }],
      limitations: ['对照过程出错，未得出微信侧结论。'],
    }
  }

  return {
    id: caseDef.id,
    component: caseDef.component,
    title: caseDef.title,
    staticStatus: caseDef.staticStatus,
    status: compared.status,
    readback: {
      present: true,
      source: redactDisplayPath(spec.path, options.layerDir ?? options.dir, [options.draftId, caseDef.draftId, readback.meta.draftId]),
      matchedBy: readback.meta.matchedBy,
      format: readback.meta.format,
      draftId: redactDraftId(readback.meta.draftId ?? spec.declaredDraftId ?? null),
      sourceSha256: shortHash(readback.content, 16),
    },
    targetMode: compared.targetMode,
    checks: compared.checks,
    baseline: compared.baseline,
    limitations:
      compared.status === 'pass'
        ? []
        : ['仅核对读回快照与原始 HTML 的差异；读者端真机渲染（尤其 iOS）不在本工具范围。'],
  }
}

function redactSensitivityMessage(error) {
  const message = error instanceof Error ? error.message : String(error)
  return redactSensitive(message).slice(0, 240)
}

export function runVerification(options) {
  const dir = resolve(options.dir)
  const layerDir = resolve(options.layerDir ?? options.dir)
  const manifestPath = resolve(options.manifest ?? join(dir, 'manifest.json'))
  const manifest = loadManifest(dir, manifestPath)
  let selectedCases = manifest.cases
  if (options.caseIds?.length) {
    const wanted = new Set(options.caseIds)
    for (const id of wanted) if (!manifest.cases.some((c) => c.id === id)) throw new Error(`--case 未在 manifest 中找到：${id}`)
    selectedCases = manifest.cases.filter((c) => wanted.has(c.id))
  }
  if (!selectedCases.length) throw new Error('没有可核对的 case')

  if (options.readback) assertLocalReadbackPath(String(options.readback))
  if (options.readbackDir && REMOTE_PATTERN.test(String(options.readbackDir).trim())) {
    throw new Error('--readback-dir 必须是本地目录（禁止远程/URL）')
  }
  if (options.readbackMap) {
    const rawMap = String(options.readbackMap).trim()
    if (REMOTE_PATTERN.test(rawMap)) throw new Error('--readback-map 必须是本地文件（禁止远程/URL）')
    if (basename(rawMap) === '.env' || basename(rawMap).startsWith('.env.')) throw new Error('--readback-map 拒绝读取凭据/环境文件')
  }
  const normalizedOptions = {
    ...options,
    dir,
    layerDir,
    manifestPath,
    readback: options.readback ? resolve(options.readback) : null,
    readbackDir: options.readbackDir ? resolve(options.readbackDir) : null,
    readbackMap: options.readbackMap ? resolve(options.readbackMap) : null,
  }
  const caches = {}
  const protectedInputs = [manifest.absPath, ...manifest.cases.map((caseDef) => caseDef.htmlPath)]
  if (normalizedOptions.readback) protectedInputs.push(normalizedOptions.readback)
  if (normalizedOptions.readbackMap) {
    protectedInputs.push(normalizedOptions.readbackMap)
    const map = loadReadbackMap(normalizedOptions.readbackMap, { baseDir: dir })
    caches.map = map
    for (const entry of map.byKey.values()) protectedInputs.push(entry.file)
  }
  if (normalizedOptions.readbackDir) {
    protectedInputs.push(normalizedOptions.readbackDir)
    const stems = new Set()
    for (const caseDef of manifest.cases) {
      stems.add(caseDef.id)
      if (caseDef.draftId) stems.add(caseDef.draftId)
    }
    if (options.draftId) stems.add(options.draftId)
    for (const stem of stems) {
      for (const suffix of ['.json', '.html', '.htm', '.readback.json', '.readback.html', '.readback.htm']) {
        protectedInputs.push(join(normalizedOptions.readbackDir, `${stem}${suffix}`))
      }
    }
  }
  for (const caseDef of manifest.cases) {
    if (caseDef.readback) protectedInputs.push(resolve(dir, caseDef.readback))
  }
  if (options.out) assertOutputPathNotInput(resolve(options.out), protectedInputs)
  const cases = selectedCases.map((caseDef) => ({
    originalHtml: caseDef.html,
    ...evaluateCase(caseDef, normalizedOptions, caches),
  }))
  const summary = {
    total: cases.length,
    pass: cases.filter((c) => c.status === 'pass').length,
    warn: cases.filter((c) => c.status === 'warn').length,
    fail: cases.filter((c) => c.status === 'fail').length,
    untested: cases.filter((c) => c.status === 'untested').length,
  }
  const report = {
    version: VERSION,
    layer: LAYER,
    generatedAt: new Date().toISOString(),
    manifest: redactDisplayPath(manifest.absPath, layerDir),
    readbackInputs: {
      mode: options.readbackMap ? 'map' : options.readbackDir ? 'dir' : options.readback ? 'single-file' : 'none',
      draftId: redactDraftId(options.draftId ?? null),
    },
    summary,
    cases,
  }
  const json = `${JSON.stringify(report, null, 2)}\n`
  for (const draftId of caches.draftIds ?? []) {
    if (json.includes(draftId)) throw new Error('证据脱敏兜底扫描失败：输出中仍含原始草稿 ID')
  }
  assertRedacted(json)
  return { report, json, summary }
}
