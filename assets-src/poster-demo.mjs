/**
 * 海报 demo：生成配图 → 渲染 → 截图 → 量版面。
 *
 * 为什么把三件事放一个脚本：demo 的价值在「图能看出效果」，而效果由渲染器的 CSS 决定。
 * 只写 Markdown 不截图，等于没人知道它到底长什么样；只截图不量，等于没人知道
 * 出血、叠压、层叠顺序到底生效没有。所以这里一次跑完并打印版面数值。
 *
 * 产物全在工作区（仓库只放代码，§34）：
 *   配图   $ARTICLES/poster-demo/*.png      （程序生成，无外链）
 *   HTML   $OUT/poster-demo/poster-demo.html
 *   截图   $OUT/poster-demo/poster-demo.png（整页）+ screen-NN.png（逐屏）
 *
 * 运行：STYLEWX_WORKSPACE=B:/stylewx-workspace node assets-src/poster-demo.mjs [主题名]
 */
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import zlib from 'node:zlib'
import { chromium } from '../packages/preview/node_modules/playwright/index.mjs'
import { renderPreview } from '@stylewx/service'
import { getPresetTheme } from '@stylewx/theme'
import { articlesDir, outDir, readEnvFile } from './paths.mjs'

for (const [k, v] of Object.entries(readEnvFile())) if (!(k in process.env)) process.env[k] = v

const THEME = process.argv[2] ?? 'bauhaus'
/** 视口宽：375px（iPhone SE / 8 这一档，主流里最窄的一档）。 */
const VIEWPORT_WIDTH = 375
const ARTICLES = articlesDir()
const IMAGE_DIR = join(ARTICLES, 'poster-demo')
const OUT = outDir('poster-demo')
const MARKDOWN = join(ARTICLES, 'poster-demo.md')

// ---------------------------------------------------------------- 程序生成配图

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buffer) {
  let c = 0xffffffff
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typed = Buffer.from(type)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typed, data])), 0)
  return Buffer.concat([length, typed, data, crc])
}

/** 用逐像素函数生成一张 RGB PNG（无依赖）。 */
function makePng(width, height, pixel) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // color type: truecolor
  const raw = Buffer.alloc(height * (1 + width * 3))
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + width * 3)
    raw[rowStart] = 0 // filter: none
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixel(x, y)
      const offset = rowStart + 1 + x * 3
      raw[offset] = r
      raw[offset + 1] = g
      raw[offset + 2] = b
    }
  }
  return Buffer.concat([signature, pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))])
}

const lerp = (a, b, t) => a + (b - a) * t
const mix = (c1, c2, t) => [Math.round(lerp(c1[0], c2[0], t)), Math.round(lerp(c1[1], c2[1], t)), Math.round(lerp(c1[2], c2[2], t))]

/** 整幅图：深夜蓝黑 + 红色圆 + 细横线（不写字，避免字体依赖）。 */
function heroArt(width, height) {
  const top = [10, 12, 18]
  const bottom = [34, 20, 20]
  const accent = [211, 47, 47]
  const cx = width * 0.72
  const cy = height * 0.44
  const radius = Math.min(width, height) * 0.34
  return (x, y) => {
    let color = mix(top, bottom, y / height)
    const dx = x - cx
    const dy = y - cy
    const dist = Math.sqrt(dx * dx + dy * dy)
    // 大圆：边缘留一圈更亮的光边
    if (dist < radius) color = mix(color, accent, 0.9)
    else if (dist < radius + 3) color = mix(color, [255, 236, 232], 0.6)
    // 三条细横线（节奏感）
    for (const ratio of [0.2, 0.5, 0.8]) {
      if (Math.abs(y - height * ratio) < 1.2) color = mix(color, [255, 255, 255], 0.5)
    }
    // 右下角斜纹
    if (x > width * 0.62 && y > height * 0.72 && (x + y) % 26 < 2) color = mix(color, [255, 255, 255], 0.16)
    return color
  }
}

/** 竖幅人像位：暖纸底 + 红色竖条 + 深色圆环。 */
function portraitArt(width, height) {
  const paper = [238, 231, 220]
  const shade = [214, 203, 188]
  const accent = [211, 47, 47]
  const ink = [26, 24, 22]
  const cx = width * 0.5
  const cy = height * 0.42
  const radius = width * 0.3
  return (x, y) => {
    let color = mix(paper, shade, y / height)
    if (x > width * 0.74 && x < width * 0.86) color = accent
    const dx = x - cx
    const dy = y - cy
    const dist = Math.sqrt(dx * dx + dy * dy)
    if (Math.abs(dist - radius) < 4) color = ink
    else if (dist < radius) color = mix(color, ink, 0.08)
    if (y > height * 0.82 && (x + y) % 22 < 2) color = mix(color, ink, 0.25)
    return color
  }
}

/** 横向画廊的四张图：同一构图、不同色相，滑动时能一眼看出「在动」。 */
function stripArt(width, height, hue) {
  const accent = HUE_ACCENTS[hue]
  return (x, y) => {
    let color = mix([16, 18, 22], [46, 48, 54], y / height)
    const band = Math.floor((x / width) * 3)
    if (y > height * 0.62 && y < height * 0.93 && band % 3 === hue % 3) color = accent
    const dx = x / width - 0.28
    const dy = y / height - 0.34
    if (Math.sqrt(dx * dx + dy * dy) < 0.19) color = mix(color, [245, 242, 236], 0.9)
    if (Math.abs(y - height * 0.55) < 1.4) color = mix(color, [255, 255, 255], 0.35)
    return color
  }
}

const HUE_ACCENTS = [
  [211, 47, 47],
  [28, 120, 189],
  [214, 158, 46],
  [58, 148, 110],
]

/** 细节纹理：深色细格，用来做拼贴的第二格。 */
function textureArt(width, height) {
  const base = [22, 23, 26]
  const accent = [211, 47, 47]
  return (x, y) => {
    let color = mix(base, [40, 42, 46], y / height)
    if (x % 48 < 1 || y % 48 < 1) color = mix(color, [255, 255, 255], 0.1)
    const dx = x / width - 0.5
    const dy = y / height - 0.5
    if (Math.sqrt(dx * dx + dy * dy) < 0.2) color = mix(color, accent, 0.55)
    return color
  }
}

function writeImages() {
  mkdirSync(IMAGE_DIR, { recursive: true })
  const images = [
    ['hero.png', 1200, 900, heroArt],
    ['portrait.png', 900, 1100, portraitArt],
    ['texture.png', 900, 900, textureArt],
    ...HUE_ACCENTS.map((_accent, index) => [
      `strip-${index + 1}.png`,
      720,
      900,
      (width, height) => stripArt(width, height, index),
    ]),
  ]
  for (const [name, width, height, art] of images) {
    const path = join(IMAGE_DIR, name)
    writeFileSync(path, makePng(width, height, art(width, height)))
    console.log('✓ 配图', path)
  }
}

// ---------------------------------------------------------------- 渲染 + 截图 + 量

async function main() {
  writeImages()
  const markdown = readFileSync(MARKDOWN, 'utf8')
  const theme = getPresetTheme(THEME)
  if (!theme) throw new Error(`未知主题：${THEME}`)

  const rendered = await renderPreview(markdown, theme, { includeScreenshot: false })
  console.log(`✓ 渲染完成：${rendered.html.length} 字节，主题 ${THEME}`)
  for (const issue of rendered.validation.issues ?? []) {
    console.log(`  [validator:${issue.level}] ${issue.message}`)
  }
  for (const d of rendered.diagnostics ?? []) console.log(`  [${d.level}] ${d.component}: ${d.message}`)

  mkdirSync(OUT, { recursive: true })
  const base = pathToFileURL(`${ARTICLES}/`).href
  const htmlPath = join(OUT, 'poster-demo.html')
  writeFileSync(
    htmlPath,
    `<!doctype html><html><head><meta charset="utf-8"><base href="${base}">` +
      `<title>stylewx 版式原语 demo</title></head>` +
      `<body style="margin:0;background:#ffffff">${rendered.html}</body></html>`,
  )
  console.log('✓ HTML', htmlPath)

  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: VIEWPORT_WIDTH, height: 844 }, deviceScaleFactor: 2 })
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' })
    await page.waitForTimeout(300)

    // 先量：截图（fullPage）会滚页面，会给 elementFromPoint / scrollY 带来偏差。
    const measurements = await page.evaluate(() => {
      const vw = window.innerWidth
      const rect = (el) => {
        const r = el.getBoundingClientRect()
        return {
          left: Math.round(r.left),
          right: Math.round(r.right),
          top: Math.round(r.top + window.scrollY),
          bottom: Math.round(r.bottom + window.scrollY),
          width: Math.round(r.width),
        }
      }
      const bleeds = [...document.querySelectorAll('[data-swx="bleed"]')].map(rect)
      const overlaps = [...document.querySelectorAll('[data-swx="overlap"]')].map((el) => {
        const r = rect(el)
        const prev = el.previousElementSibling
        return { ...r, prevBottom: prev ? rect(prev).bottom : null }
      })
      const screens = [...document.querySelectorAll('[data-swx="screen"]')].map(rect)
      const splits = [...document.querySelectorAll('[data-swx="split"]')].map(rect)
      const cols = [...document.querySelectorAll('[data-swx="col"]')].map(rect)
      // 滚动容器用「计算样式里 overflow-x 是 auto/scroll」来找 —— v1/v2 层级不同，不写死路径。
      const findScroller = (el) =>
        [...el.querySelectorAll('section')].find((node) => {
          const overflowX = getComputedStyle(node).overflowX
          return overflowX === 'auto' || overflowX === 'scroll'
        })
      const hscrolls = [...document.querySelectorAll('[data-swx="hscroll"]')].map((el) => {
        const scroller = findScroller(el)
        if (!scroller) return null
        const track = scroller.querySelector('section')
        const items = [...(track?.children ?? [])]
        const images = [...scroller.querySelectorAll('img')]
        return {
          clientWidth: Math.round(scroller.clientWidth),
          scrollWidth: Math.round(scroller.scrollWidth),
          maxScroll: Math.round(scroller.scrollWidth - scroller.clientWidth),
          itemCount: items.length,
          // 不溢出成两行：所有子项的 top 应该一样
          rows: new Set(items.map((item) => Math.round(item.getBoundingClientRect().top))).size,
          // 不变形：渲染宽高比与原始宽高比的偏差（1 = 完全不变）
          ratios: images.map((img) =>
            Number(((img.getBoundingClientRect().width / img.getBoundingClientRect().height) / (img.naturalWidth / img.naturalHeight)).toFixed(3)),
          ),
        }
      })
      // 横向溢出：找出超出视口右侧的元素（负外边距 / 宽度写错时会先报）。
      // 滚动容器内部的元素天然在视口外，那是滚动内容，不是溢出。
      const inScroller = (el) => {
        for (let node = el.parentElement; node; node = node.parentElement) {
          const overflowX = getComputedStyle(node).overflowX
          if (overflowX === 'auto' || overflowX === 'scroll') return true
        }
        return false
      }
      const overflowing = [...document.querySelectorAll('body *')]
        .filter((el) => !inScroller(el) && el.getBoundingClientRect().right > vw + 0.5)
        .slice(0, 5)
        .map((el) => `${el.tagName.toLowerCase()}${el.dataset.swx ? `[${el.dataset.swx}]` : ''} right=${Math.round(el.getBoundingClientRect().right)}`)
      return {
        vw,
        scrollWidth: document.documentElement.scrollWidth,
        scrollY: window.scrollY,
        bleeds,
        overlaps,
        screens,
        splits,
        cols,
        hscrolls,
        overflowing,
      }
    })

    console.log(`\n── 版面实测（${VIEWPORT_WIDTH}px 视口）──`)
    console.log(`视口 ${measurements.vw}px，文档 scrollWidth ${measurements.scrollWidth}px，初始 scrollY ${measurements.scrollY}`)
    measurements.bleeds.forEach((b, i) => console.log(`bleed#${i + 1}: left=${b.left} right=${b.right} width=${b.width}`))
    measurements.overlaps.forEach((o, i) =>
      console.log(
        `overlap#${i + 1}: top=${o.top}，上一块 bottom=${o.prevBottom} → ${o.prevBottom === null ? '?' : o.prevBottom - o.top > 0 ? `重叠 ${o.prevBottom - o.top}px` : `缝 ${o.top - o.prevBottom}px`}`,
      ),
    )
    measurements.screens.forEach((s, i) => console.log(`screen#${i + 1}: left=${s.left} right=${s.right} height=${s.bottom - s.top}`))
    measurements.splits.forEach((s, i) => console.log(`split#${i + 1}: left=${s.left} width=${s.width}`))
    measurements.cols.forEach((c, i) => console.log(`col#${i + 1}: left=${c.left} width=${c.width}`))
    measurements.hscrolls.forEach((h, i) => {
      if (!h) {
        console.log(`hscroll#${i + 1}: 找不到滚动容器`)
        return
      }
      console.log(
        `hscroll#${i + 1}: ${h.itemCount} 项，可视宽 ${h.clientWidth}px，可滚宽 ${h.scrollWidth}px` +
          `（最大滑 ${h.maxScroll}px），子项占 ${h.rows} 行，宽高比偏差 ${h.ratios.join(' / ')}`,
      )
    })
    if (measurements.overflowing.length) {
      console.log(`横向溢出（>${measurements.vw}px）：`)
      for (const item of measurements.overflowing) console.log('  -', item)
    } else {
      console.log('横向溢出：无')
    }

    // 层叠顺序：验证重叠块真的盖在上一块上面（命中测试，而不是看 CSS 里写了什么）
    const zCheck = await page.evaluate(() => {
      const overlap = document.querySelector('[data-swx="overlap"]')
      if (!overlap) return null
      const r = overlap.getBoundingClientRect()
      const point = { x: r.left + r.width / 2, y: r.top + 4 }
      const hit = document.elementFromPoint(point.x, point.y)
      return { hitTag: hit ? hit.tagName : null, inside: overlap.contains(hit), top: Math.round(r.top) }
    })
    console.log(`层叠顺序：重叠块顶边 y=${zCheck?.top} 处命中 ${zCheck?.hitTag ?? '（无元素）'}，命中点属于该重叠块 = ${zCheck?.inside}`)

    const shot = join(OUT, 'poster-demo.png')
    await page.screenshot({ path: shot, fullPage: true })
    console.log('\n✓ 整页截图', shot)

    // 横向画廊：拖到最右再截一张，证明它真的在滚（不是只把 CSS 写上去了）。
    // 真机手势与惯性滑动本仓库验不了（§35.6），这里只能验「可滚、不卡在 0、不变形、不挤成两行」。
    const hscroll = await page.$('[data-swx="hscroll"]')
    if (hscroll) {
      const before = join(OUT, 'hscroll-start.png')
      await hscroll.screenshot({ path: before })
      const scrolled = await page.evaluate(() => {
        const root = document.querySelector('[data-swx="hscroll"]')
        const scroller = [...root.querySelectorAll('section')].find((node) => {
          const overflowX = getComputedStyle(node).overflowX
          return overflowX === 'auto' || overflowX === 'scroll'
        })
        if (!scroller) return null
        scroller.scrollLeft = scroller.scrollWidth
        return { scrollLeft: Math.round(scroller.scrollLeft), max: Math.round(scroller.scrollWidth - scroller.clientWidth) }
      })
      const after = join(OUT, 'hscroll-scrolled.png')
      await hscroll.screenshot({ path: after })
      console.log(`→ 滚动实测：scrollLeft 设为最大后 = ${scrolled?.scrollLeft}px（最大 ${scrolled?.max}px）`)
      console.log('  截图', before, '/', after)
      // 归零，否则后面的逐屏截图会停在滑完的状态（整页图已在前一步拍完，不受影响）。
      await page.evaluate(() => {
        const root = document.querySelector('[data-swx="hscroll"]')
        const scroller = [...root.querySelectorAll('section')].find((node) => {
          const overflowX = getComputedStyle(node).overflowX
          return overflowX === 'auto' || overflowX === 'scroll'
        })
        if (scroller) scroller.scrollLeft = 0
      })
    }

    // 逐屏截图：一屏一张，方便逐屏判断
    const blocks = await page.$$('[data-swx="screen"], [data-swx="bleed"], [data-swx="split"]')
    for (let i = 0; i < blocks.length; i += 1) {
      const path = join(OUT, `block-${String(i + 1).padStart(2, '0')}.png`)
      await blocks[i].screenshot({ path })
      console.log('  逐屏截图', path)
    }
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error('[poster-demo] 失败：', error)
  process.exitCode = 1
})
