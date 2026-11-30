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
 *   截图   $OUT/poster-demo/poster-demo.png（整页）+ block-NN.png（逐屏）
 *
 * 满屏出血（`edge="screen"`）在本机**会**越出视口：本地只有容器内边距，没有读者端那圈 chrome。
 * 所以溢出分两类报：出血块的越界是预期的，其余才是写坏了（§35.12）。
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

/** 宽幅出血图：给「铺满屏幕两侧」那一屏用的横条（深底 + 红大圆 + 左侧竖条节奏）。 */
function bandArt(width, height) {
  const top = [12, 14, 20]
  const bottom = [30, 18, 20]
  const accent = [211, 47, 47]
  const cx = width * 0.68
  const cy = height * 0.5
  const radius = height * 0.62
  return (x, y) => {
    let color = mix(top, bottom, y / height)
    const dist = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2)
    if (dist < radius) color = mix(color, accent, 0.86)
    else if (dist < radius + 4) color = mix(color, [255, 236, 232], 0.55)
    // 左侧竖条：宽度不同也能看出这张图确实被裁到了（不是缩小后居中）
    if (x < width * 0.34 && x % 90 < 6) color = mix(color, [245, 242, 236], 0.22)
    // 上下两条细光带
    for (const ratio of [0.08, 0.92]) if (Math.abs(y - height * ratio) < 2) color = mix(color, [255, 255, 255], 0.4)
    return color
  }
}

function writeImages() {
  mkdirSync(IMAGE_DIR, { recursive: true })
  const images = [
    ['hero.png', 1200, 900, heroArt],
    ['band.png', 1500, 620, bandArt],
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
      // 根容器的左右内边距（= 主题 pagePadding）：用来把「预期内溢」与「写坏了」分开。
      const rootPad = Number.parseFloat(getComputedStyle(document.body.firstElementChild).paddingLeft) || 0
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
        .map((el) => {
          const right = Math.round(el.getBoundingClientRect().right)
          // 满屏出血块会把整棵子树一起推出视口，所以要看「最近的负外边距祖先」：
          // 它多出来的那截 = 出血量 − pagePadding，正好就是读者端 chrome（本机没有这圈留白，
          // 真机上它正好贴到屏幕边，§35.12）。
          let bleed = null
          for (let node = el; node && node !== document.body; node = node.parentElement) {
            if ((Number.parseFloat(getComputedStyle(node).marginLeft) || 0) < 0) {
              bleed = node
              break
            }
          }
          const bleedOver = bleed ? Math.round(-(Number.parseFloat(getComputedStyle(bleed).marginLeft) || 0) - rootPad) : 0
          return {
            label: `${el.tagName.toLowerCase()}${el.dataset.swx ? `[${el.dataset.swx}]` : ''}`,
            over: right - vw,
            bleedOver,
            bleedRoot: bleed ? `${bleed.tagName.toLowerCase()}${bleed.dataset.swx ? `[${bleed.dataset.swx}]` : ''}` : null,
          }        })
      return {
        vw,
        rootPad,
        scrollWidth: document.documentElement.scrollWidth,
        scrollY: window.scrollY,
        bleeds,
        overlaps,
        screens,
        splits,
        cols,
        hscrolls,
        overflowing,
        folds: [...document.querySelectorAll('[data-swx="fold"]')].map((el) => {
          const scroller = [...el.querySelectorAll('section')].find((node) => {
            const overflowY = getComputedStyle(node).overflowY
            return overflowY === 'auto' || overflowY === 'scroll'
          })
          if (!scroller) return { found: false }
          const box = scroller.getBoundingClientRect()
          // 渐隐层：root 的最后一个「有 background-image 且负 margin-top」的直接子节点
          const fade = [...el.children].find((node) => (Number.parseFloat(getComputedStyle(node).marginTop) || 0) < 0)
          const fadeRect = fade ? fade.getBoundingClientRect() : null
          const next = el.nextElementSibling
          return {
            found: true,
            height: Math.round(box.height),
            clientHeight: scroller.clientHeight,
            scrollHeight: scroller.scrollHeight,
            maxScroll: scroller.scrollHeight - scroller.clientHeight,
            overflowX: getComputedStyle(scroller).overflowX,
            overflowY: getComputedStyle(scroller).overflowY,
            display: getComputedStyle(scroller).display,
            radius: getComputedStyle(scroller).borderRadius,
            fadeTop: fadeRect ? Math.round(fadeRect.top - box.top) : null,
            fadeBottom: fadeRect ? Math.round(fadeRect.bottom - box.top) : null,
            // 滚动容器底边与下一块顶边的距离（正 = 没被下一块压住）
            gapToNext: next ? Math.round(next.getBoundingClientRect().top - box.bottom) : null,
          }
        }),
        aspectImages: [...document.querySelectorAll('[data-swx="image"] img')].map((img) => {
          const box = img.getBoundingClientRect()
          return {
            boxW: Math.round(box.width),
            boxH: Math.round(box.height),
            boxRatio: Number((box.width / box.height).toFixed(3)),
            declared: getComputedStyle(img).aspectRatio,
            objectFit: getComputedStyle(img).objectFit,
            naturalRatio: Number((img.naturalWidth / img.naturalHeight).toFixed(3)),
          }
        }),
        heroes: [...document.querySelectorAll('[data-swx="hero"]')].map((el) => {
          const style = getComputedStyle(el)
          const box = el.getBoundingClientRect()
          const body = el.querySelector('[data-swx-body]')
          const bodyRect = body ? body.getBoundingClientRect() : null
          // 多层背景：按顶层逗号切（括号内的逗号不算）
          const layers = []
          let depth = 0
          let buf = ''
          for (const ch of style.backgroundImage) {
            if (ch === '(') depth += 1
            else if (ch === ')') depth -= 1
            if (ch === ',' && depth === 0) {
              layers.push(buf.trim())
              buf = ''
            } else buf += ch
          }
          if (buf.trim()) layers.push(buf.trim())
          return {
            height: Math.round(box.height),
            layers: layers.map((l) => (l.startsWith('linear-gradient') ? 'linear-gradient' : l.startsWith('url') ? 'url' : l)),
            backgroundSize: style.backgroundSize,
            justify: style.justifyContent,
            color: style.color,
            backgroundColor: style.backgroundColor,
            // 文字块在盒子里的位置（0 = 顶边，1 = 底边）：验证 align 真的把字推到了那一端
            textAnchor: bodyRect ? Number(((bodyRect.top + bodyRect.height / 2 - box.top) / box.height).toFixed(2)) : null,
            padding: style.padding,
          }
        }),
      }
    })

    console.log(`\n── 版面实测（${VIEWPORT_WIDTH}px 视口）──`)
    const totalOver = measurements.scrollWidth - measurements.vw
    console.log(
      `视口 ${measurements.vw}px，文档 scrollWidth ${measurements.scrollWidth}px` +
        `${totalOver > 0 ? `（+${totalOver}px 就是满屏出血在本机多出的那截）` : ''}，初始 scrollY ${measurements.scrollY}`,
    )
    // 满屏出血在本机一定越界（本机没有读者端那圈 chrome）；标出来，别让看日志的人以为写坏了。
    const spillNote = (left) => (left < 0 ? `  ← 满屏出血：本机左右各越界 ${-left}px（读者端 chrome，真机正好贴边，§35.12）` : '')
    measurements.bleeds.forEach((b, i) => console.log(`bleed#${i + 1}: left=${b.left} right=${b.right} width=${b.width}${spillNote(b.left)}`))
    measurements.overlaps.forEach((o, i) =>
      console.log(
        `overlap#${i + 1}: top=${o.top}，上一块 bottom=${o.prevBottom} → ${o.prevBottom === null ? '?' : o.prevBottom - o.top > 0 ? `重叠 ${o.prevBottom - o.top}px` : `缝 ${o.top - o.prevBottom}px`}`,
      ),
    )
    measurements.screens.forEach((s, i) => console.log(`screen#${i + 1}: left=${s.left} right=${s.right} height=${s.bottom - s.top}${spillNote(s.left)}`))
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
    measurements.folds.forEach((f, i) => {
      if (!f.found) {
        console.log(`fold#${i + 1}: 找不到滚动容器（height 没生效？）`)
        return
      }
      console.log(
        `fold#${i + 1}: 容器高 ${f.clientHeight}px（声明 ${f.height}），内容高 ${f.scrollHeight}px → 最大上滑 ${f.maxScroll}px；` +
          `${f.display} / overflow ${f.overflowY}·${f.overflowX}${f.radius !== '0px' ? ` ← 圆角 ${f.radius}（会裁内容，不该有）` : ''}`,
      )
      console.log(
        `  渐隐层占 ${f.fadeTop}…${f.fadeBottom}px（容器高 ${f.clientHeight}px），底边到下一块 ${f.gapToNext}px` +
          `（命中测试另做：要在元素进入视口后量，见下面的「折叠命中测试」）`,
      )
    })
    measurements.aspectImages.forEach((img, i) => {
      // Chromium 的 computed aspect-ratio 是「宽 / 高」（`9 / 16` = 0.5625）
      const parts = img.declared.split('/').map((s) => Number(s.trim()))
      const declaredRatio = parts.length === 2 && (parts[1] ?? 0) > 0 ? (parts[0] ?? 0) / (parts[1] ?? 1) : null
      const drift = declaredRatio === null ? '—' : Math.abs(img.boxRatio - declaredRatio).toFixed(3)
      console.log(
        `image#${i + 1}: 盒子 ${img.boxW}×${img.boxH}（比例 ${img.boxRatio}），声明 ${img.declared || '（无）'}（偏差 ${drift}），` +
          `原图比例 ${img.naturalRatio}，object-fit ${img.objectFit}`,
      )
    })
    measurements.heroes.forEach((h, i) => {
      console.log(
        `hero#${i + 1}: 高 ${h.height}px，背景层 [${h.layers.join(' → ')}]（第一层画在最上面），` +
          `background-size ${h.backgroundSize}，justify-content ${h.justify}，字色 ${h.color}`,
      )
      console.log(`  文字块中心落在盒子 ${h.textAnchor} 处（0=顶边 / 1=底边），内边距 ${h.padding}`)
    })
    // 溢出的两类要分开：出血块（及其子树）越出本机视口是**预期**（本机没有读者端 chrome），
    // 其余才是写坏了（§35.12）。混在一行报，会让满屏出血的样板看起来像 bug。
    const expectedSpill = measurements.overflowing.filter((o) => o.bleedOver > 0 && o.over <= o.bleedOver + 1)
    const violations = measurements.overflowing.filter((o) => !expectedSpill.includes(o))
    if (expectedSpill.length) {
      const roots = [...new Set(expectedSpill.map((o) => o.bleedRoot))].join('、')
      const spill = Math.max(...expectedSpill.map((o) => o.over))
      console.log(`满屏出血（本机越界 = 预期）：${expectedSpill.length} 个元素（最外层 ${roots}），最多越界 ${spill}px`)
      console.log(`  └ 越界 = 读者端 chrome（pagePadding ${measurements.rootPad}px 之外多出来的那截）；`)
      console.log(`    真机上这截正好被微信的两侧留白吃掉，边界落在屏幕边、不产生横向滚动（§35.12）`)
    }
    if (violations.length) {
      console.log(`横向溢出（>${measurements.vw}px，非出血块 → 要查）：`)
      for (const o of violations) console.log(`  - ${o.label} 越界 ${o.over}px`)
    }
    if (!measurements.overflowing.length) console.log('横向溢出：无')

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

    // 折叠：命中测试必须在元素进入视口之后做（elementFromPoint 用的是视口坐标，
    // 页面长的时候不滚过去就永远返回 null）。
    const foldHit = await page.evaluate(() => {
      const fold = document.querySelector('[data-swx="fold"]')
      if (!fold) return null
      fold.scrollIntoView({ block: 'center' })
      const scroller = [...fold.querySelectorAll('section')].find((node) => {
        const overflowY = getComputedStyle(node).overflowY
        return overflowY === 'auto' || overflowY === 'scroll'
      })
      const fade = [...fold.children].find((node) => (Number.parseFloat(getComputedStyle(node).marginTop) || 0) < 0)
      if (!scroller || !fade) return null
      const r = fade.getBoundingClientRect()
      const hit = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2))
      const result = {
        hitTag: hit ? hit.tagName.toLowerCase() : null,
        inScroller: hit ? scroller.contains(hit) : null,
        pointerEvents: getComputedStyle(fade).pointerEvents,
      }
      window.scrollTo(0, 0)
      return result
    })
    if (foldHit) {
      console.log(
        `折叠命中测试：渐隐层中心点命中 ${foldHit.hitTag}，落在滚动内容里 = ${foldHit.inScroller}（pointer-events ${foldHit.pointerEvents}）`,
      )
    }

    // 渐隐层到底画在文字上面还是下面：拿同一块元素 A/B 两张图比像素。
    // 只是「声明了 linear-gradient」不等于「看得到渐变」—— 非定位块的背景绘制阶段
    // 早于前一块的行内文字，没有 transform 抬层的话它会被文字盖住，两张图会一模一样。
    const foldEl = await page.$('[data-swx="fold"]')
    if (foldEl) {
      const withFade = await foldEl.screenshot()
      const fadeHidden = await page.evaluate(() => {
        const fold = document.querySelector('[data-swx="fold"]')
        const fade = [...fold.children].find((node) => (Number.parseFloat(getComputedStyle(node).marginTop) || 0) < 0)
        if (!fade) return false
        fade.style.display = 'none'
        return true
      })
      if (fadeHidden) {
        const withoutFade = await foldEl.screenshot()
        await page.evaluate(() => {
          const fold = document.querySelector('[data-swx="fold"]')
          const fade = [...fold.children].find((node) => (Number.parseFloat(getComputedStyle(node).marginTop) || 0) < 0)
          if (fade) fade.style.display = ''
        })
        const changed = Buffer.compare(withFade, withoutFade) !== 0
        console.log(
          `渐隐层可见性：藏掉渐隐层后截图${changed ? '变了' : '一模一样 ← 渐变被文字盖住了，等于没做'}（${withFade.length} / ${withoutFade.length} 字节）`,
        )
        writeFileSync(join(OUT, 'fold-with-fade.png'), withFade)
        writeFileSync(join(OUT, 'fold-without-fade.png'), withoutFade)
      }
    }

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

    // 逐屏截图：一屏一张，方便逐屏判断。
    // 不能用 element.screenshot()：满屏出血块的左边界在 x<0（本机画布之外），
    // 它在这种元素上会截出一张上下错位的图（实测偏了 scrollIntoView 停下的那个 offset）。
    // 改成「整页坐标 + clip」：左边最多裁到 0（那戳 22px 本机根本不在画布里）。
    const blocks = await page.$$(
      '[data-swx="screen"], [data-swx="bleed"], [data-swx="split"], [data-swx="fold"], [data-swx="hero"], [data-swx="image"]',
    )
    for (let i = 0; i < blocks.length; i += 1) {
      const path = join(OUT, `block-${String(i + 1).padStart(2, '0')}.png`)
      const { clip, offCanvasLeft } = await blocks[i].evaluate((el) => {
        const r = el.getBoundingClientRect()
        const rawLeft = Math.round(r.left + window.scrollX)
        const left = Math.max(0, rawLeft)
        const top = Math.round(r.top + window.scrollY)
        return {
          // 出血块的左边可能落在 x<0（本机画布之外），那部分物理上截不到，只能裁掉。
          offCanvasLeft: Math.max(0, -rawLeft),
          clip: {
            x: left,
            y: top,
            width: Math.round(Math.min(document.documentElement.scrollWidth, r.right + window.scrollX) - left),
            height: Math.round(Math.min(document.documentElement.scrollHeight, r.bottom + window.scrollY) - top),
          },
        }
      })
      await page.screenshot({ path, fullPage: true, clip })
      console.log(`  逐屏截图 ${path}${offCanvasLeft ? `（左侧 ${offCanvasLeft}px 在本机画布之外，截不到）` : ''}`)
    }
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error('[poster-demo] 失败：', error)
  process.exitCode = 1
})
