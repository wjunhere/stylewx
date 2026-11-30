/**
 * 版式原语实测：微信草稿 API 对「海报式版面」所需 CSS 的取舍。
 *
 * 为什么要单独跑一遍：海报感靠三件确定性手法（负外边距 / 层叠 / flex 权重），
 * 社区经验只能证明「编辑器里看得见」，不能证明「draft/get 之后还在」。html 里
 * 出现 `position` 一律不可用（已知被过滤），所以任何「用绝对定位做版式」的方案都免谈；
 * 但负外边距、层叠顺序这些**没有实测过**的，必须实测。
 *
 * 做法（同一条草稿，五段）：
 *   A. 逐项声明表：每个声明单独放在一个 `data-probe="k"` 块里，读回后逐属性核对；
 *   B. 真实产物：用新原语渲染一小段海报版面，读回后**按 data-swx 逐个元素对比声明**；
 *   C. 横向画廊：滚动容器 / 超宽 track / 子项定宽逐条核对；
 *   D. 一屏高度：`100vh` / `100dvh` / `100svh` 三块**并排**（差 1px 也看得见底边不齐）；
 *   E. 出血阶梯：`-32…-56px` 七档 + 一条不出血的参照条，只问两件事（见下）。
 *   E2. `edge="screen"` 的真实产物（组件自己算的出血量，不是手写数字）。
 *
 * v4 起只让真人回答两件事（§35.14）：
 *   ① 阶梯里哪一档刚好贴到屏幕左右两边；② 整页能不能左右晃 / 右侧有没有被裁。
 *   v3 那八项（vh 占多少屏、叠压看到谁、skew/rotate、竖排、aspect）已在 Android 真机过完，
 *   结论写进 docs/design/poster-layout.md §35.11–§35.13，这里不再问。
 *
 * 运行：STYLEWX_WORKSPACE=B:/stylewx-workspace node apps/mcp-server/scripts/probe-wechat-poster-css.mjs
 * 前置：先跑 `node assets-src/poster-demo.mjs` 生成 `articles/poster-demo/strip-*.png`。
 *      为什么不用外链占位图：实测 `relocate:false` 时微信会把外链 `<img>` **整条删掉**，
 *      于是“图片样式存活”这项就无从核对；改成真上传（本地图 → 素材库 → mmbiz.qpic.cn）
 *      才是生产里真实走的那条路。
 *
 * 注意：会真实写入一条测试草稿（标题带 [probe] 前缀）到公众号草稿箱。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadConfigFromEnv, WeChatClient, publishDraft } from '@stylewx/publisher'
import { READER_CHROME_PX, MAX_SAFE_BLEED } from '@stylewx/components'
import { renderPreview } from '@stylewx/service'
import { closePreviewBrowser, getBrowser } from '@stylewx/preview'
import { getPresetTheme } from '@stylewx/theme'
import { articlesDir, outDir, readEnvFile } from '../../../assets-src/paths.mjs'

// 凭据只从工作区 .env 取（不进仓库）；已有的环境变量优先。
for (const [k, v] of Object.entries(readEnvFile())) if (!(k in process.env)) process.env[k] = v

/** 画廊配图（demo 脚本生成）：本地路径 → 真上传，避免外链被删。 */
const IMAGE_DIR = join(articlesDir(), 'poster-demo')
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' }

function resolveLocalAsset(src) {
  if (!src.startsWith('poster-demo/')) return undefined
  const file = join(IMAGE_DIR, src.slice('poster-demo/'.length))
  if (!existsSync(file)) throw new Error(`缺少 demo 配图 ${file}：先跑 node assets-src/poster-demo.mjs`)
  return { bytes: readFileSync(file), mimeType: MIME[extname(file).toLowerCase()] ?? 'image/png' }
}

/** A. 逐项声明表：每项测一个「版式手法」。 */
const CASES = [
  {
    key: 'm-top',
    label: '负上外边距 margin-top:-20px（纵向叠压的基础）',
    style: 'background:#f3f4f6;height:60px;margin-top:-20px',
    expect: { 'margin-top': '-20px' },
  },
  {
    key: 'm-short',
    label: '负外边距简写 margin:0 0 -20px（块压块）',
    style: 'background:#f3f4f6;height:60px;margin:0 0 -20px',
    expect: { margin: '0 0 -20px' },
  },
  {
    key: 'm-side',
    label: '左右负外边距 margin:0 -28px（横向出血）',
    style: 'background:#e5e7eb;height:60px;margin:0 -28px',
    expect: { margin: '0 -28px' },
  },
  {
    key: 'z',
    label: 'z-index:3 + transform:translateZ(0)（无 position 也能分层）',
    style: 'background:#dbeafe;height:60px;z-index:3;transform:translateZ(0)',
    expect: { 'z-index': '3', transform: 'translateZ(0)' },
  },
  {
    key: 'position',
    label: 'position:relative（对照组：已知会被过滤）',
    style: 'background:#fee2e2;height:60px;position:relative;top:-10px',
    expect: { position: 'relative', top: '-10px' },
  },
  {
    key: 'flex-weight',
    label: 'flex:6 1 0%（逐列权重，拼贴的基础）',
    style: 'background:#dcfce7;height:60px;flex:6 1 0%;min-width:0',
    expect: { flex: '6 1 0%', 'min-width': '0' },
  },
  {
    key: 'min-height',
    label: 'min-height:320px + flex 垂直居中（整屏构图）',
    style: 'background:#fef3c7;min-height:320px;display:flex;flex-direction:column;justify-content:center',
    expect: { 'min-height': '320px', 'justify-content': 'center' },
  },
  {
    key: 'gradient',
    label: 'background-image 线性渐变（色块屏的渐变底）',
    style: 'height:60px;background-image:linear-gradient(160deg,#0f172a,#334155)',
    expect: { 'background-image': 'linear-gradient(160deg,#0f172a,#334155)' },
  },
  {
    key: 'overflow-x',
    label: '滚动容器 overflow-x:auto + overflow-y:hidden',
    style: 'overflow-x:auto;overflow-y:hidden',
    expect: { 'overflow-x': 'auto', 'overflow-y': 'hidden' },
    inner: 'width:1000%;display:inline-block',
  },
  {
    key: 'track',
    label: '超宽 track + max-width !important（v2，防读者端夹回 100%）',
    style: 'overflow:hidden;width:500%;max-width:500% !important;box-sizing:border-box',
    expect: { overflow: 'hidden', width: '500%', 'max-width': '500% !important' },
  },
  {
    key: 'cell',
    label: '子项 inline-block + width:20%（v2）',
    style: 'display:inline-block;vertical-align:middle;width:20%;box-sizing:border-box;padding-right:12px',
    expect: { display: 'inline-block', 'vertical-align': 'middle', width: '20%', 'padding-right': '12px' },
  },
  {
    key: 'clip',
    label: 'overflow:hidden（圆角裁切）',
    style: 'height:60px;border-radius:14px;overflow:hidden;background:#e0e7ff',
    expect: { overflow: 'hidden', 'border-radius': '14px' },
  },
  {
    key: 'scale',
    label: 'transform:scale(0.95)（参考例里的色块收缩）',
    style: 'height:60px;transform:scale(0.95);background:#fae8ff',
    expect: { transform: 'scale(0.95)' },
  },
  {
    key: 'box-sizing',
    label: 'box-sizing:border-box（有 padding 还铺满时要它）',
    style: 'height:60px;box-sizing:border-box;padding:10px;background:#f1f5f9',
    expect: { 'box-sizing': 'border-box', padding: '10px' },
  },
]

/** B. 真实产物：用新原语拼一小段海报版面（含 edge="screen" 与竖排字）。 */
const POSTER_MARKDOWN = `:::bleed{edge="24"}
:::screen{tone="dark" min-height="240px" eyebrow="PROBE" title="整屏色块" subtitle="上下出血 + 垂直居中"}
:::
:::
:::overlap{pull="auto" z="2" bg="#ffffff" radius="12px" pad="16px"}
压在色块上的卡片
:::
::::split{gap="0"}
:::col{span="6" bg="#e5e7eb" pad="20px"}
左栏 6
:::
:::col{span="4" bg="#d1d5db" pad="20px" pull="16" z="2"}
右栏 4，压过来 16px
:::
::::
:::screen{tone="soft" pad="20px" skew="-3"}
斜切色块（Android 已验生效且不被裁）
:::
:::vtext{height="200px" tone="dark"}
竖排标题写在这
:::
:::hscroll{scroll="true" item="64" space="12"}
![一](poster-demo/strip-1.png)
![二](poster-demo/strip-2.png)
![三](poster-demo/strip-3.png)
![四](poster-demo/strip-4.png)
:::
`

/**
 * D. 一屏高度：三块并排（100vh / 100dvh / 100svh）。
 *
 * 并排而不是上下摆，是为了「差 1px 也一眼看得见」：三块底边齐平 = 该内核里三者同值；
 * 不齐 = 不同值。主人只需瞄一眼，不用回答（§35.14）。
 */
function vhTrioHtml() {
  const cells = [
    ['100vh', '#fecaca'],
    ['100dvh', '#bfdbfe'],
    ['100svh', '#bbf7d0'],
  ]
    .map(
      ([unit, color]) =>
        `<section style="display:inline-block;vertical-align:top;width:33.33%;box-sizing:border-box;padding-right:4px">` +
        `<section style="background:#111;color:#fff;font-size:11px;line-height:20px;text-align:center">${unit}</section>` +
        `<section data-trio="${unit}" style="height:${unit};background:${color};box-sizing:border-box;border-bottom:3px solid #111">` +
        `<section style="font-size:11px;line-height:1.4;padding:6px 4px">高度 ${unit}</section>` +
        `</section></section>`,
    )
    .join('')
  return (
    `<section style="padding:0 16px;font-size:15px;line-height:1.75;color:#333">` +
    `<section style="font-size:17px;font-weight:600;margin:28px 0 4px">D. 一屏高度：三块并排</section>` +
    `<section style="font-size:13px;color:#666;margin-bottom:10px">` +
    `三块底边齐平就说明该内核里三个单位同值（实现上只需输出 vh + dvh 回落）。` +
    `<br><strong>这块不用回答</strong>，一眼看即可。</section>` +
    `</section>` +
    `<section style="padding:0 16px;font-size:0">${cells}</section>`
  )
}

/**
 * E. 出血阶梯（v4）：**往下探**。v3 量到 `-32px` 仍贴不到屏幕边，所以这轮从 32 到 56。
 * 主人只需回答两件事：哪一档刚好贴到屏幕边、整页能不能左右晃（§35.14）。
 * 已回：**-44px 贴边**（= 内边距 22 + chrome 22，§35.15）。
 */
const LADDER = [32, 36, 40, 44, 48, 52, 56]
/** 阶梯容器自身的左右内边距：贴边的出血量 = 它 + 读者端 chrome，别在文案里另写一个数。 */
const LADDER_PAD = 22
/** 阶梯标出来的「贴到屏幕边」出血量（真机口径，不是心里值；§35.15）。 */
const LADDER_CALIBRATED = LADDER_PAD + READER_CHROME_PX
const LADDER_COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6']

function ladderHtml() {
  const bars = LADDER.map(
    (n, i) =>
      `<section data-probe="e-${n}" style="height:44px;margin:0 -${n}px 6px;background:${LADDER_COLORS[i]};box-sizing:border-box">` +
      `<section style="font-size:13px;line-height:44px;color:#fff;font-weight:700;text-align:center">-${n}px</section></section>`,
  ).join('')
  return (
    `<section style="padding:0 16px;font-size:15px;line-height:1.75;color:#333">` +
    `<section style="font-size:17px;font-weight:600;margin:28px 0 4px">E. 出血阶梯（-32…-56）</section>` +
    `<section style="font-size:13px;color:#666;margin-bottom:10px">` +
    `下面这层的左右内边距 = ${LADDER_PAD}px（相当于主题 pagePadding）。` +
    `<br><strong>只看两件事</strong>：① 哪一档刚好贴到屏幕左右两边（差一截也算没贴）；` +
    `② 整页能不能左右晃、右侧有没有被裁 —— 只剩下白边不算问题。</section>` +
    `</section>` +
    `<section style="padding-left:${LADDER_PAD}px;padding-right:${LADDER_PAD}px;background:#f8fafc">` +
    // 参照条：不出血、只用 width:100%，它的两端就是「正文内框的边」
    `<section style="height:24px;margin:0 0 6px;background:#94a3b8">` +
    `<section style="font-size:12px;line-height:24px;color:#fff;text-align:center">参照：width:100%（正文内框，不出血）</section></section>` +
    bars +
    `</section>`
  )
}

/**
 * E2. 真的用 `edge="screen"` 渲一块（不是手写数字）。
 *
 * 验证组件算出的值（主题页边距 + READER_CHROME_PX）在读者端能不能到屏幕边。
 * v4 那轮已据此回填 chrome = 22（§35.15）；再跑时它应该贴着屏幕边，差一截就是新的地形。
 */
function edgeScreenHtml(html, bleed, pagePadding) {
  return (
    `<section style="padding:0 16px;font-size:15px;line-height:1.75;color:#333">` +
    `<section style="font-size:17px;font-weight:600;margin:28px 0 4px">E2. edge="screen"（组件自己算的出血量）</section>` +
    `<section style="font-size:13px;color:#666;margin-bottom:10px">` +
    `这块由 <code>:::bleed{edge="screen"}</code> 真实渲染，值 = 主题页边距 ${pagePadding} + 读者端 chrome ${READER_CHROME_PX}` +
    ` = <strong>${bleed}px</strong>（安全阀 ${MAX_SAFE_BLEED}px；贴边标定值 ${LADDER_CALIBRATED}px，§35.15）。` +
    `阶梯那层的内边距是 ${LADDER_PAD}px，这里是主题页边距 ${pagePadding}px，所以它比阶梯贴边的 ${LADDER_CALIBRATED}px ${bleed >= LADDER_CALIBRATED ? '多' : '少'} ${Math.abs(bleed - LADDER_CALIBRATED)}px —— 页边距的差，不是 bug。` +
    `它应该和 E 段贴边那一档一样贴着屏幕边；差一截就把 E 段贴边的档位告诉我。</section>` +
    `</section>` +
    html
  )
}

function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function caseHtml(c) {
  const inner = c.inner ? `<section style="${escapeHtml(c.inner)}">横向画廊内层</section>` : '内容'
  return `<section data-probe="${c.key}"><section style="${escapeHtml(c.style)}">${inner}</section></section>`
}

/**
 * 本地测量（Chromium 375×812）：量的是**浏览器语义**，不能当读者端结论。
 *
 * 这里能回答三件仓库里能回答的事：
 * ① `vh` / `dvh` / `svh` 在 Chromium 里分别是多少 px（与 `window.innerHeight` 的关系）；
 * ② 出血阶梯到多少 px 开始让**本页**横向溢出（域限 = 容器内边距，读者端 chrome 量不到）；
 * ③ `edge="screen"` 实际输出了多少负外边距。
 * 真实读者端只能真机看，见 §35.14。
 */
async function measureLocally(bodyHtml) {
  const dir = outDir('probe-v4')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'probe-v4.html')
  const base = pathToFileURL(`${articlesDir()}/`).href
  writeFileSync(
    file,
    `<!doctype html><html><head><meta charset="utf-8"><base href="${base}">` +
      `<title>probe v4</title></head><body style="margin:0;background:#fff">${bodyHtml}</body></html>`,
  )

  const browser = await getBrowser()
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1 })
  try {
    await page.goto(pathToFileURL(file).href, { waitUntil: 'load' })
    await page.waitForTimeout(200)
    const data = await page.evaluate((ladder) => {
      const rect = (el) => {
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { h: Math.round(r.height), w: Math.round(r.width), left: Math.round(r.left), right: Math.round(r.right) }
      }
      const bars = ladder.map((n) => {
        const el = document.querySelector(`[data-probe="e-${n}"]`)
        return el ? { n, ...rect(el) } : null
      })
      // D 段三块并排：取每块的高度（底边差 1px 都要能看出来）
      const trio = [...document.querySelectorAll('[data-trio]')].map((el) => ({
        unit: el.getAttribute('data-trio'),
        ...rect(el),
      }))
      return {
        viewport: { w: window.innerWidth, h: window.innerHeight },
        doc: { scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight },
        trio,
        bars,
        writingMode: getComputedStyle(document.querySelector('[data-probe="real"] [data-swx="vtext"]') ?? document.body).writingMode,
      }
    }, LADDER)
    return { file, data }
  } finally {
    await page.close()
  }
}

async function draftGet(client, config, mediaId) {
  const token = await client.getAccessToken()
  const base = config.baseUrl ?? 'https://api.weixin.qq.com'
  const res = await fetch(`${base}/cgi-bin/draft/get?access_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ media_id: mediaId }),
  })
  return res.json()
}

/** 解析 `a:b;c:d` 形式的声明串（键小写）。 */
function parseStyle(style) {
  const out = {}
  for (const segment of String(style).split(';')) {
    const trimmed = segment.trim()
    if (!trimmed) continue
    const colon = trimmed.indexOf(':')
    if (colon <= 0) continue
    out[trimmed.slice(0, colon).trim().toLowerCase()] = trimmed.slice(colon + 1).trim()
  }
  return out
}

/** 取 `data-probe="key"` 之后**第一个** style 属性（那就是被测的内层块）。 */
function probeStyle(html, key) {
  const at = html.indexOf(`data-probe="${key}"`)
  if (at === -1) return null
  const chunk = html.slice(at, at + 3000)
  const m = /style="([^"]*)"/.exec(chunk)
  return m ? parseStyle(m[1]) : null
}

/** 按 data-swx 收集每个组件根元素的声明（文档顺序，同名组件多次出现也能对上）。 */
function collectSwx(html) {
  const map = new Map()
  const re = /<section[^>]*?style="([^"]*)"[^>]*?data-swx="([^"]+)"/g
  let m
  while ((m = re.exec(html)) !== null) {
    const name = m[2]
    if (!map.has(name)) map.set(name, [])
    map.get(name).push(parseStyle(m[1]))
  }
  return map
}

async function main() {
  const config = loadConfigFromEnv()
  const client = new WeChatClient(config)
  const theme = getPresetTheme('modern-editorial')
  const rendered = await renderPreview(POSTER_MARKDOWN, theme, { includeScreenshot: false })
  // E2 用组件真实渲染（不是手写 39px）：顺带证明 edge="screen" 的算法本身没写错。
  const edgeScreen = await renderPreview(':::bleed{edge="screen" bg="#dc2626" pad="18px"}\nedge="screen" 的出血块\n:::', theme, {
    includeScreenshot: false,
  })
  const bleedMatch = /margin-left:-(\d+)px/.exec(edgeScreen.html)
  const edgeScreenBleed = bleedMatch ? Number(bleedMatch[1]) : 0
  // 主题自己的水平页边距（用来解释 edge="screen" 的算式）
  const pagePaddingH = edgeScreenBleed - READER_CHROME_PX

  const table = CASES.map(caseHtml).join('\n')
  const content =
    // 首屏横幅：这条草稿是 v4、对应哪些实现，开稿就能看到。
    `<section style="padding:16px;font-size:15px;line-height:1.75;color:#333">` +
    `<section style="border:2px solid #D32F2F;padding:10px 12px;margin-bottom:16px;font-size:14px;line-height:1.7">` +
    `<strong>本稿 = 版式原语 v4</strong>（v3 的那八项已在 Android 真机过完，结论写进 §35.11–§35.13，这轮不再问）。` +
    `<br><strong>只需回两件事</strong>：` +
    `<br>① E 段那八条里，哪一档刚好贴到屏幕左右两边（还差一截也算没贴）；` +
    `<br>② 整页能不能左右晃、右侧有没有被裁。</section>` +
    `<section style="font-size:13px;color:#666">D 段（一屏高度）不用回答，瞄一眼即可；A/B/C 段是属性存活自检，看不懂也不影响。</section>` +
    `</section>` +
    // E 先上：主人最省事的就是先看这个（不用先滚过一大段属性表）。
    ladderHtml() +
    edgeScreenHtml(edgeScreen.html, edgeScreenBleed, pagePaddingH) +
    vhTrioHtml() +
    // A：属性存活表。A 段有意写了 width:500% 这种块，不裁就会把整页撑宽 —— 必须包住，
    // 否则它会污染「整页能不能左右晃」这个唯一重要的判据。
    `<section style="padding:16px;font-size:15px;line-height:1.75;color:#333">` +
    `<section style="font-size:17px;font-weight:600;margin:28px 0 12px">A. 逐项声明（属性存活自检）</section>` +
    `<section style="overflow:hidden">${table}</section>` +
    `<section style="font-size:17px;font-weight:600;margin:24px 0 12px">B. 真实渲染产物（原语 + 竖排字）</section>` +
    `<section data-probe="real">${rendered.html}</section>` +
    `</section>`

  const title = `[probe] 版式原语 v4（出血阶梯 -32…-56 + edge="screen"） ${new Date().toISOString().slice(0, 16)}`

  // 先本地量，再发：本地数字只能说明浏览器语义，不能当读者端结论。
  const local = await measureLocally(content)
  const vp = local.data.viewport
  console.log('\n[本地 375×812] 一屏高度（三块并排，底边差 1px 也算不同值）：')
  console.log(`  viewport   ${vp.w}×${vp.h}px`)
  for (const cell of local.data.trio) {
    console.log(`  ${cell.unit.padEnd(9)} ${cell.w}×${cell.h}px`)
  }
  console.log(`  → 文档 scrollWidth=${local.data.doc.scrollWidth}px（视口 ${vp.w}px；A 段已用 overflow:hidden 包住，这里的溢出只可能来自阶梯）`)
  console.log(`\n[本地 375×812] 出血阶梯（容器内边距 ${LADDER_PAD}px，越界 = left<0 或 right>视口）：`)
  for (const bar of local.data.bars) {
    if (!bar) continue
    const spill = bar.left < 0 || bar.right > vp.w
    console.log(
      `  -${String(bar.n).padEnd(2)}px  left=${String(bar.left).padStart(4)} right=${String(bar.right).padStart(4)} ${spill ? '← 已溢出' : ''}`,
    )
  }
  console.log(
    `\n[本地] edge="screen" 输出 margin-left:-${edgeScreenBleed}px（= 主题页边距 ${pagePaddingH} + READER_CHROME_PX ${READER_CHROME_PX}；安全阀 ${MAX_SAFE_BLEED}px）`,
  )
  console.log(`  本地 HTML：${local.file}`)

  const result = await publishDraft(client, { title, content, resolveLocal: resolveLocalAsset })
  console.log('[probe] 草稿已写入，media_id =', result.media_id)
  console.log(`[probe] 已搬运图片 ${result.uploadedImages.length} 张（失败 ${result.failedImages?.length ?? 0}）`)
  if (result.failedImages?.length) console.log('[probe] 未搬运的图片：', result.failedImages.length)

  const draft = await draftGet(client, config, result.media_id)
  if (draft.errcode) {
    console.error('[probe] draft/get 失败：', draft.errcode, draft.errmsg)
    process.exitCode = 1
    return
  }
  const stored = draft.news_item?.[0]?.content ?? ''
  console.log(`[probe] 取回正文长度 = ${stored.length}（发送前 ${content.length}）\n`)

  console.log('[A] 逐项声明存活情况：')
  let survived = 0
  let total = 0
  for (const c of CASES) {
    const style = probeStyle(stored, c.key)
    const parts = []
    let ok = true
    for (const [prop, expected] of Object.entries(c.expect)) {
      total += 1
      const actual = style?.[prop]
      const match = actual !== undefined && actual.replace(/\s+/g, '') === expected.replace(/\s+/g, '')
      if (match) {
        survived += 1
        parts.push(`${prop}=${actual} ✓`)
      } else {
        ok = false
        parts.push(`${prop}=${actual === undefined ? '（被删）' : actual} ✗ 期望 ${expected}`)
      }
    }
    console.log(`  ${ok ? '✅' : '❌'} ${c.key.padEnd(12)} ${c.label}`)
    console.log(`       ${parts.join(' | ')}`)
  }
  console.log(`\n[A] 属性级：${survived}/${total} 保留\n`)

  console.log('[B] 真实产物逐属性对比（本地渲染 → draft/get）：')
  const before = collectSwx(rendered.html)
  // 只比 B 段：E2 那段也是 :::bleed，按文档顺序会串位，所以从 data-probe="real" 之后开始收。
  const realAt = stored.indexOf('data-probe="real"')
  const after = collectSwx(realAt === -1 ? stored : stored.slice(realAt))
  for (const [name, list] of before) {
    const round = after.get(name) ?? []
    list.forEach((decls, index) => {
      const got = round[index]
      if (!got) {
        console.log(`  ❌ ${name}#${index} 整段丢失`)
        return
      }
      const dropped = []
      const changed = []
      for (const [prop, value] of Object.entries(decls)) {
        if (!(prop in got)) dropped.push(prop)
        else if (got[prop].replace(/\s+/g, '') !== value.replace(/\s+/g, '')) changed.push(`${prop}: ${value} → ${got[prop]}`)
      }
      const added = Object.keys(got).filter((prop) => !(prop in decls))
      const head = `  ${dropped.length || changed.length ? '❌' : '✅'} ${name}#${index}`
      if (!dropped.length && !changed.length) {
        console.log(`${head} 全部 ${Object.keys(decls).length} 条声明保留`)
      } else {
        console.log(head)
        if (dropped.length) console.log(`       被删：${dropped.join(', ')}`)
        if (changed.length) console.log(`       被改：${changed.join('；')}`)
      }
      if (added.length) console.log(`       （微信新增：${added.join(', ')}）`)
    })
  }

  console.log('[C] 横向画廊：滚动容器 / 超宽 track / 子项定宽 逐条核对：')
  // hscroll 是 POSTER_MARKDOWN 里最后一个组件，所以从它的标记切片到正文末尾就行。
  const hscrollAt = stored.indexOf('data-swx="hscroll"')
  const strip = hscrollAt === -1 ? '' : stored.slice(hscrollAt).replace(/\s+/g, '')
  if (!strip) {
    console.log('  ❌ 取回正文里找不到 :::hscroll 产物')
  } else {
    // 逐条对 v2 结构（与真机可滑的已发布文章同构）：少了任何一条都是回归。
    const targets = [
      ['overflow-x:auto', '滚动容器能滚'],
      ['display:inline-block', 'inline-block 布局（不用 flex）'],
      ['vertical-align:top', '滚动容器 vertical-align'],
      ['overflow-y:hidden', '不拉出竖向滚动'],
      ['overflow:hidden', '轨道裁切'],
      ['width:256%', '超宽 track（4 张 × 64%）'],
      ['max-width:256%!important', '轨道抬 max-width（防读者端夹回 100%）'],
      ['width:25%', '子项定宽（100 / 4）'],
      ['vertical-align:middle', '子项对齐'],
      ['padding-right:12px', '项间距'],
      ['height:auto', '图片不被拉长'],
      ['box-sizing:border-box', '图片不被主题描边撑宽'],
    ]
    for (const [needle, label] of targets) {
      console.log(`  ${strip.includes(needle) ? '✅' : '❌'} ${label}（${needle}）`)
    }
    // 反面断言：v1 的死因就是这两样，它们不该再出现在画廊里。
    const forbidden = [
      ['display:flex', 'flex 轨道（v1 死因）'],
      ['flex:none', 'flex:none 子项（v1 死因）'],
      ['position:', 'position（读者端会过滤）'],
      ['flex:1', 'flex:1 滚动容器（v1 死因）'],
    ]
    for (const [needle, label] of forbidden) {
      console.log(`  ${strip.includes(needle) ? '❌ 仍然出现' : '✅ 无'} ${label}（${needle}）`)
    }
    console.log(`  （img 数量 ${(strip.match(/<img/g) ?? []).length}，期望 4）`)
  }

  console.log('\n[E] 出血阶梯：七条负外边距逐条核对：')
  const flat = stored.replace(/\s+/g, '')
  for (const n of LADDER) {
    console.log(`  ${flat.includes(`margin:0-${n}px6px`) || flat.includes(`-${n}px`) ? '✅' : '❌'} -${n}px`)
  }
  console.log('\n[E2] edge="screen" 与竖排字：')
  const e2Checks = [
    [`margin-left:-${edgeScreenBleed}px`, `edge="screen" 的出血量（${edgeScreenBleed}px）`],
    ['writing-mode:vertical-rl', '竖排字 writing-mode 保留'],
    ['height:100vh', 'height:100vh 保留'],
    ['height:100dvh', 'height:100dvh 保留'],
    ['height:100svh', 'height:100svh 保留'],
  ]
  for (const [needle, label] of e2Checks) {
    console.log(`  ${flat.includes(needle.replace(/\s+/g, '')) ? '✅' : '❌'} ${label}（${needle}）`)
  }

  const positionCount = (stored.match(/position\s*:/g) ?? []).length
  console.log(`\n[B] 取回正文里 position 声明出现 ${positionCount} 次（含对照组，对照组那处也被删，所以正常就是 0）`)
  const importantCount = (stored.match(/!important/g) ?? []).length
  console.log(`[B] 取回正文里 !important 出现 ${importantCount} 次`)
  // 关浏览器：preview 的 Browser 是进程级单例，不关进程不会退。
  await closePreviewBrowser()
}

main().catch(async (error) => {
  console.error('[probe] 失败：', error)
  await closePreviewBrowser().catch(() => {})
  process.exitCode = 1
})
