/**
 * 版式原语实测：微信草稿 API 对「海报式版面」所需 CSS 的取舍。
 *
 * 为什么要单独跑一遍：海报感靠几件确定性手法（负外边距 / 层叠 / flex 权重 / 固定高度滚动 / 背景图），
 * 社区经验只能证明「编辑器里看得见」，不能证明「draft/get 之后还在」。html 里出现 `position`
 * 一律不可用（已知被过滤），所以任何「用绝对定位做版式」的方案都免谈；其余**没有实测过**的
 * 声明必须实测。
 *
 * 做法（同一条草稿）：
 *   F. 竖向折叠：一条真实渲染的 `:::fold`（组件产物，不是手写 HTML）—— 只问「框内能不能往上滑」
 *   G. 图片比例：9:16 / 4:3 / 1:1 三张 + 一张不给 aspect 的对照 —— 只问「比例对不对、有没有拉变形」
 *   H. 图上叠字：正确层序 / 反序对照 / 无图退化 —— 只问「字看不看得清、反序的压暗层是不是没了」
 *   A. 逐项声明表：每个声明单独放在一个 `data-probe="k"` 块里，读回后逐属性核对
 *   B. 真实产物：用新原语渲染一小段海报版面，读回后**按 data-swx 逐个元素对比声明**
 *   C. 横向画廊：滚动容器 / 超宽 track / 子项定宽逐条核对
 *   D. 一屏高度：`100vh` / `100dvh` / `100svh` 三块**并排**（差 1px 也看得见底边不齐）
 *   E. 出血阶梯：v4 已验（`-44px` 刚好贴边，§35.15），这轮**不用回答**，想复核再看
 *
 * v5 起只让真人回答三件事（§35.17）：F/G/H 各一条。v3/v4 的那些（vh 占多少屏、叠压看到谁、
 * skew/rotate、竖排、aspect、出血贴边）已在 Android 真机过完，结论写进 docs/design/poster-layout.md
 * §35.11–§35.15，这里不再问。
 *
 * 运行：STYLEWX_WORKSPACE=B:/stylewx-workspace node apps/mcp-server/scripts/probe-wechat-poster-css.mjs
 * 前置：先跑 `node assets-src/poster-demo.mjs` 生成 `articles/poster-demo/*.png`。
 *      为什么不用外链占位图：实测 `relocate:false` 时微信会把外链 `<img>` **整条删掉**，
 *      于是「图片样式存活」这项就无从核对；改成真上传（本地图 → 素材库 → mmbiz.qpic.cn）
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
    // v5 新增：折叠的核心声明。`overflow` 必须成对给，只写 -y 会被补出横向滚动条。
    key: 'fold-scroll',
    label: 'v5 折叠：固定高度 + overflow-y:auto + overflow-x:hidden（框内上滑）',
    style: 'display:inline-block;width:100%;vertical-align:top;height:120px;overflow-y:auto;overflow-x:hidden;box-sizing:border-box;background:#f8fafc',
    expect: {
      display: 'inline-block',
      'vertical-align': 'top',
      height: '120px',
      'overflow-y': 'auto',
      'overflow-x': 'hidden',
    },
    html: '<section style="height:600px;background:linear-gradient(#ffffff,#dddddd);font-size:13px">很高的一块内容（本段用来验 overflow 存活）</section>',
  },
  {
    // v5 新增：渐隐层要画在文字上面，靠的就是 transform 抬层叠上下文 + 不吃触摸。
    key: 'fade-layer',
    label: 'v5 渐隐层：transform:translateZ(0) + pointer-events:none',
    style: 'height:56px;margin-top:-56px;background-image:linear-gradient(to bottom,rgba(255,255,255,0),#ffffff);transform:translateZ(0);pointer-events:none',
    expect: {
      'margin-top': '-56px',
      transform: 'translateZ(0)',
      'pointer-events': 'none',
      'background-image': 'linear-gradient(to bottom,rgba(255,255,255,0),#ffffff)',
    },
  },
  {
    // v5 新增：图片比例走「img + aspect-ratio + object-fit」这条路（路线 A）。
    // 注意这是 **img 上的 aspect-ratio**，与 v3 验过的 section 上的不是同一个用例。
    key: 'img-aspect',
    label: 'v5 图片比例：<img> + aspect-ratio:9/16 + object-fit:cover（路线 A）',
    tag: 'img',
    src: 'poster-demo/portrait.png',
    style: 'width:100%;height:auto;display:block;object-fit:cover;aspect-ratio:9/16',
    expect: { 'aspect-ratio': '9/16', 'object-fit': 'cover', height: 'auto' },
  },
  {
    // v5 新增：图上叠字的底 —— 多层背景（压暗层在前 = 画在最上面）+ cover。
    key: 'bg-layers',
    label: 'v5 叠字底：多层 background-image（渐变在前）+ background-size:cover',
    style: "background-image:linear-gradient(to bottom,rgba(0,0,0,0.05),rgba(0,0,0,0.6)),url('poster-demo/band.png');background-size:cover;background-position:center;background-repeat:no-repeat;min-height:120px",
    expect: {
      'background-size': 'cover',
      'background-position': 'center',
      'background-repeat': 'no-repeat',
      'min-height': '120px',
    },
    expectContains: { 'background-image': 'linear-gradient(to bottom,rgba(0,0,0,0.05),rgba(0,0,0,0.6)),url(' },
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

/** B. 真实产物：用新原语拼一小段海报版面（含 v5 的三个新能力）。 */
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
:::fold{height="160px" hint="↑ 向上滑动（B 段，属性自检）"}
- 折叠里的第一行
- 第二行
- 第三行
- 第四行
- 第五行
- 第六行
- 第七行
- 第八行
- 第九行
- 第十行
:::
:::image{src="poster-demo/portrait.png" aspect="9/16" fit="cover" caption="B 段：9:16"}
:::
:::hero{image="poster-demo/band.png" height="220px" align="end" scrim="0.55"}
**B 段：图上叠字**
:::
`

/** F 段：竖向折叠（组件真实产物）。 */
const FOLD_MARKDOWN = `:::fold{height="200px" hint="↑ 向上滑动查看剩余名单" hint-color="#6b7280"}
### 主创名单（14 人）

- 导演｜林知远
- 编剧｜沈南乔
- 摄影指导｜陆行舟
- 美术指导｜顾青禾
- 剪辑｜周牧
- 原创音乐｜宋时雨
- 声音设计｜徐斯白
- 造型｜何砚
- 调色｜叶朗
- 制片人｜闻溪
- 监制｜祁南
- 出品｜示例影业
- 联合出品｜示例文化
- 特别鸣谢｜所有把长名单看完的人
:::`

/** G 段：图片比例（三张不同比例 + 一张不给 aspect 的对照）。 */
const ASPECT_MARKDOWN = `:::image{src="poster-demo/portrait.png" aspect="9/16" fit="cover" caption="G1：9:16（原图 900×1100，应被裁成竖幅，不该压扁）"}
:::
:::image{src="poster-demo/band.png" aspect="4/3" fit="cover" caption="G2：4:3（原图 1500×620，应被裁成 4:3）"}
:::
:::image{src="poster-demo/texture.png" aspect="1/1" fit="cover" caption="G3：1:1（原图 900×900，正方形，应当没变化）"}
:::
:::image{src="poster-demo/portrait.png" caption="G4：对照 —— 不给 aspect，按原图（900×1100）"}
:::`

/** H 段：图上叠字（正确层序 / 无图退化）。反序对照用下面手写的 raw HTML。 */
const HERO_MARKDOWN = `:::hero{image="poster-demo/portrait.png" height="360px" align="end" scrim="0.55"}
### H1：压暗层在图的上面（正确层序）

白色文字压在图的下半部。这里没有一处 position。
:::
:::hero{image="poster-demo/band.png" height="220px" align="center" scrim="0.5"}
H3：文字居中
:::
:::hero{tone="dark" height="200px" align="center"}
### H4：没有背景图

退化成纯色块屏，不是一块空白。
:::`

/**
 * H2：**反序**对照 —— `url()` 写在渐变前面。
 *
 * CSS 里多层背景**第一层画在最上面**，所以这个顺序会把压暗层藏到图后面（图不透明时完全看不见）。
 * 手写 HTML 而不是用组件：组件只输出正确层序，这个对照就是要看「错的顺序长什么样」。
 * 里面的本地图会走 relocate 真上传（与其它图同一条路）。
 */
const HERO_REVERSE_HTML =
  `<section style="background-image:url('poster-demo/portrait.png'),linear-gradient(to bottom,rgba(0,0,0,0.05),rgba(0,0,0,0.75));` +
  `background-size:cover;background-position:center;background-repeat:no-repeat;min-height:300px;box-sizing:border-box;` +
  `display:flex;flex-direction:column;justify-content:flex-end;padding:26px 22px;color:#ffffff;margin:0 0 16px">` +
  `<section style="font-size:17px;font-weight:700;line-height:1.5">H2：图在前、渐变在后（反序）</section>` +
  `<section style="font-size:13px;line-height:1.7;opacity:0.9">如果这块的底图比 H1 亮很多（字也更难看清），就说明层序真的决定压暗层在不在。</section>` +
  `</section>`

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
 * E. 出血阶梯（v4）：**已验，不用回答**。
 * v4 那轮 `-44px` 刚好贴到屏幕边 → 读者端 chrome 回填 22（§35.15）。保留它只为「想复核时能重跑」。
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
    `<section style="font-size:17px;font-weight:600;margin:28px 0 4px">E. 出血阶梯（-32…-56）· v4 已验，不用回答</section>` +
    `<section style="font-size:13px;color:#666;margin-bottom:10px">` +
    `v4 那轮已经回过：<strong>-44px 刚好贴到屏幕左右两边</strong>，所以读者端 chrome = 44 − ${LADDER_PAD} = ${READER_CHROME_PX}px（§35.15）。` +
    `这轮<strong>不需要再看</strong>；哪天想复核贴边，重看这两条就行。</section>` +
    `</section>` +
    `<section style="padding-left:${LADDER_PAD}px;padding-right:${LADDER_PAD}px;background:#f8fafc">` +
    `<section style="height:24px;margin:0 0 6px;background:#94a3b8">` +
    `<section style="font-size:12px;line-height:24px;color:#fff;text-align:center">参照：width:100%（正文内框，不出血）</section></section>` +
    bars +
    `</section>`
  )
}

/** 一段「看什么 / 失败长什么样」的说明块。 */
function askBlock(index, title, what, fails) {
  return (
    `<section style="padding:16px 16px 0;font-size:15px;line-height:1.75;color:#333">` +
    `<section style="font-size:18px;font-weight:700;margin:24px 0 6px">${index}. ${title}</section>` +
    `<section style="font-size:13px;color:#444;background:#fff7ed;border-left:3px solid #f59e0b;padding:8px 10px;margin-bottom:10px">` +
    `<strong>看什么</strong>：${what}<br><strong>失败长什么样</strong>：${fails}</section>` +
    `</section>`
  )
}

function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function caseHtml(c) {
  if (c.tag === 'img') {
    return `<section data-probe="${c.key}"><img src="${escapeHtml(c.src)}" alt="probe" style="${escapeHtml(c.style)}"></section>`
  }
  const inner = c.html ? c.html : c.inner ? `<section style="${escapeHtml(c.inner)}">横向画廊内层</section>` : '内容'
  return `<section data-probe="${c.key}"><section style="${escapeHtml(c.style)}">${inner}</section></section>`
}

/**
 * 本地测量（Chromium 375×812）：量的是**浏览器语义**，不能当读者端结论。
 *
 * 这里能回答三件仓库里能回答的事：
 * ① `vh` / `dvh` / `svh` 在 Chromium 里分别是多少 px（与 `window.innerHeight` 的关系）；
 * ② 折叠的框内滚动量、图片比例是否等于声明值、图上叠字的层序与文字位置；
 * ③ `edge="screen"` 实际输出了多少负外边距。
 * 真实读者端只能真机看，见 §35.17。
 */
async function measureLocally(bodyHtml) {
  const dir = outDir('probe-v5')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'probe-v5.html')
  const base = pathToFileURL(`${articlesDir()}/`).href
  writeFileSync(
    file,
    `<!doctype html><html><head><meta charset="utf-8"><base href="${base}">` +
      `<title>probe v5</title></head><body style="margin:0;background:#fff">${bodyHtml}</body></html>`,
  )

  const browser = await getBrowser()
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1 })
  try {
    await page.goto(pathToFileURL(file).href, { waitUntil: 'load' })
    await page.waitForTimeout(200)
    const data = await page.evaluate(() => {
      const rect = (el) => {
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { h: Math.round(r.height), w: Math.round(r.width), left: Math.round(r.left), right: Math.round(r.right) }
      }
      // D 段三块并排：取每块的高度（底边差 1px 都要能看出来）
      const trio = [...document.querySelectorAll('[data-trio]')].map((el) => ({
        unit: el.getAttribute('data-trio'),
        ...rect(el),
      }))
      // F 段折叠：容器高 / 内容高 / 可滚量 / overflow 的实际计算值
      const fold = (() => {
        const root = document.querySelector('[data-swx="fold"]')
        if (!root) return null
        const scroller = [...root.querySelectorAll('section')].find((node) => {
          const overflowY = getComputedStyle(node).overflowY
          return overflowY === 'auto' || overflowY === 'scroll'
        })
        if (!scroller) return { found: false }
        const style = getComputedStyle(scroller)
        return {
          found: true,
          clientHeight: scroller.clientHeight,
          scrollHeight: scroller.scrollHeight,
          maxScroll: scroller.scrollHeight - scroller.clientHeight,
          display: style.display,
          overflowY: style.overflowY,
          overflowX: style.overflowX,
          borderRadius: style.borderRadius,
        }
      })()
      // G 段比例：盒子比例 vs 声明比例 vs 原图比例
      const images = [...document.querySelectorAll('[data-swx="image"] img')].map((img) => {
        const box = img.getBoundingClientRect()
        return {
          boxW: Math.round(box.width),
          boxH: Math.round(box.height),
          boxRatio: Number((box.width / box.height).toFixed(3)),
          declared: getComputedStyle(img).aspectRatio,
          objectFit: getComputedStyle(img).objectFit,
          naturalRatio: Number((img.naturalWidth / img.naturalHeight).toFixed(3)),
        }
      })
      // H 段层序：把 background-image 按顶层逗号切开，看谁在前
      const heroes = [...document.querySelectorAll('[data-swx="hero"]')].map((el) => {
        const style = getComputedStyle(el)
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
          layers: layers.map((l) => (l.startsWith('linear-gradient') ? 'linear-gradient' : l.startsWith('url') ? 'url' : l)),
          backgroundSize: style.backgroundSize,
          justify: style.justifyContent,
          color: style.color,
        }
      })
      return {
        viewport: { w: window.innerWidth, h: window.innerHeight },
        doc: { scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight },
        trio,
        fold,
        images,
        heroes,
      }
    }, LADDER)
    return { file, data }
  } finally {
    await page.close()
  }
}

/**
 * 取从 `data-swx="name"` 开始的这一段（到下一个组件的 data-swx 为止），去掉空白。
 *
 * 不能用「从这里切 N 个字符」：后面紧跟着别的组件，它们的 display:flex / background-position
 * 会把「无 flex 轨道」「无 position」这些反面断言全部弄红。
 */
function swxSlice(html, name, limit = 8000) {
  const at = html.indexOf(`data-swx="${name}"`)
  if (at === -1) return ''
  const rest = html.slice(at, at + limit)
  const next = rest.indexOf('data-swx="', 12)
  return (next === -1 ? rest : rest.slice(0, next)).replace(/\s+/g, '')
}

/** 比声明时把 url(…) 统一成 url(*)：图从本地路径换成 mmbiz 是本分，不是回归。 */
function normalizeStyleValue(value) {
  return value.replace(/\s+/g, '').replace(/url\([^)]*\)/g, 'url(*)')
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

/**
 * 解析 `a:b;c:d` 形式的声明串（键小写）。
 *
 * **只在括号外按 `;` 切**：微信把背景图存成 `url(&quot;…&quot;)`，那个 `;` 在括号内，
 * 按裸 `;` 切会把一条声明碎成两条（背景图值被截成 `url(&quot`），对比结果全是假的「被改」。
 */
function parseStyle(style) {
  const out = {}
  const segments = []
  let depth = 0
  let start = 0
  const text = String(style)
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '(') depth += 1
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (ch === ';' && depth === 0) {
      segments.push(text.slice(start, i))
      start = i + 1
    }
  }
  segments.push(text.slice(start))
  for (const segment of segments) {
    const trimmed = segment.trim()
    if (!trimmed) continue
    const colon = trimmed.indexOf(':')
    if (colon <= 0) continue
    out[trimmed.slice(0, colon).trim().toLowerCase()] = trimmed.slice(colon + 1).trim()
  }
  return out
}

/** 从 at 起找一个标签的结尾 `>`（跳过引号内的 `>`，同 AGENTS.md 铁律⑨）。 */
function findTagEnd(html, at) {
  let quote = ''
  for (let i = at; i < html.length; i += 1) {
    const ch = html[i]
    if (quote) {
      if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '>') {
      return i
    }
  }
  return -1
}

/**
 * 取 `data-probe="key"` 那个块**内层**的 style。
 *
 * 必须跳过外层开标签再找：微信会重排属性（把 `style` 挑到后面，甚至清成 `style=""`），
 * 直接拿「第一个 style」可能拿到外层那个空串，于是整张表全报「被删」。
 */
function probeStyle(html, key) {
  const at = html.indexOf(`data-probe="${key}"`)
  if (at === -1) return null
  const end = findTagEnd(html, at)
  if (end === -1) return null
  const chunk = html.slice(end + 1, end + 3000)
  const m = /style="([^"]*)"/.exec(chunk)
  return m ? parseStyle(m[1]) : null
}

/**
 * 按 data-swx 收集每个组件根元素的声明（文档顺序，同名组件多次出现也能对上）。
 *
 * 不能用 `/style="…"[^>]*data-swx/` 这种「先 style 后 data-swx」的假设：
 * 微信保存时会**重排属性**（实测：`data-swx` / `data-swx-props` / `data-swx-src` 跑到 `style` 前面），
 * 按顺序写死就会漏掉整个组件，误报「整段丢失」。所以先把开标签切出来，再在标签内分别找两个属性。
 */
function collectSwx(html) {
  const map = new Map()
  let at = 0
  while ((at = html.indexOf('<section', at)) !== -1) {
    const end = findTagEnd(html, at)
    if (end === -1) break
    const tag = html.slice(at, end + 1)
    at = end + 1
    const swx = /data-swx="([^"]+)"/.exec(tag)
    if (!swx) continue
    const style = /style="([^"]*)"/.exec(tag)
    const name = swx[1]
    if (!map.has(name)) map.set(name, [])
    map.get(name).push(style ? parseStyle(style[1]) : {})
  }
  return map
}

async function main() {
  const config = loadConfigFromEnv()
  const client = new WeChatClient(config)
  const theme = getPresetTheme('modern-editorial')
  const rendered = await renderPreview(POSTER_MARKDOWN, theme, { includeScreenshot: false })
  const foldHtml = (await renderPreview(FOLD_MARKDOWN, theme, { includeScreenshot: false })).html
  const aspectHtml = (await renderPreview(ASPECT_MARKDOWN, theme, { includeScreenshot: false })).html
  const heroHtml = (await renderPreview(HERO_MARKDOWN, theme, { includeScreenshot: false })).html
  // 主题自己的水平页边距（用来解释 edge="screen" 的算式）
  const edgeScreen = await renderPreview(':::bleed{edge="screen" bg="#dc2626" pad="18px"}\nedge="screen" 的出血块\n:::', theme, {
    includeScreenshot: false,
  })
  const bleedMatch = /margin-left:-(\d+)px/.exec(edgeScreen.html)
  const edgeScreenBleed = bleedMatch ? Number(bleedMatch[1]) : 0
  const pagePaddingH = edgeScreenBleed - READER_CHROME_PX

  const table = CASES.map(caseHtml).join('\n')
  const content =
    // 首屏横幅：这条草稿是 v5、对应哪些实现、只要回三件事，开稿就能看到。
    `<section style="padding:16px;font-size:15px;line-height:1.75;color:#333">` +
    `<section style="border:2px solid #D32F2F;padding:10px 12px;margin-bottom:16px;font-size:14px;line-height:1.7">` +
    `<strong>本稿 = 版式原语 v5</strong>（F 竖向折叠 / G 图片比例 / H 图上叠字，三段分别对应 ` +
    `<code>:::fold</code> / <code>:::image{aspect}</code> / <code>:::hero</code>）。` +
    `<br><strong>只需回三件事</strong>：` +
    `<br>① F 段：能不能用手指在框里往上滑（滑不动 = 失败）；` +
    `<br>② G 段：G1/G2/G3 的比例对不对、图有没有被拉变形；` +
    `<br>③ H 段：H1 的字看不看得清、H2（反序）的压暗层是不是没了。` +
    `<br>外加一句：整页能不能左右晃、右侧有没有被裁。` +
    `<br>D/E/A/B 段不用回答（D 一眼看，E 是 v4 已验的旧数据，A/B 是属性存活自检）。</section>` +
    `<section style="font-size:13px;color:#666">v3/v4 的旧结论（一屏高度 / 叠压 / 斜切 / 竖排 / 出血贴边 44px）已写进 ` +
    `docs/design/poster-layout.md §35.11–§35.15，这轮不再问。</section>` +
    `</section>` +
    // 三个新能力先上：主人最省事的就是先看这三段（不用先滚过一大段属性表）。
    askBlock('F', '竖向折叠（:::fold）', '框里的名单有 14 行，只露出 200px 高。用手指在**框内**往上滑，看能不能滚到「特别鸣谢」那一行。', '框内滑不动（页面跟着滚，框里的内容不动）；底边渐隐挡住触摸（在底部那条渐变上拖不动，但别处能拖）；整块高度不对（塌成内容全高或只剩一条）。') +
    `<section style="padding:0 16px">${foldHtml}</section>` +
    askBlock('G', '图片比例（:::image{aspect}）', 'G1 竖幅 9:16、G2 横幅 4:3、G3 正方形 1:1，G4 是不给比例的对照（按原图 900×1100）。看比例对不对、内容是不是被裁而不是被压扁。', '图被压扁/拉长（人变胖变瘦、圆变椭圆）；比例没生效（G1 显示成原图那样偏方）；图整个不见。') +
    `<section style="padding:0 16px">${aspectHtml}</section>` +
    askBlock('H', '图上叠字（:::hero）', 'H1 白字压在图的下半部；H2 是同一张图、但把 url 写在渐变前面（反序）；H3 居中；H4 没有背景图。看 H1 的字认不认得出、H2 的底图是不是明显更亮。', '字看不清（背景太亮/压暗层没生效）；H2 和 H1 看起来一样亮（说明层序没起作用）；H4 是一块空白（退化没生效）；图整块不显示（背景图没搬上素材库）。') +
    `<section style="padding:0 16px">${heroHtml}${HERO_REVERSE_HTML}</section>` +
    vhTrioHtml() +
    ladderHtml() +
    // A：属性存活表。A 段有意写了 width:500% 这种块，不裁就会把整页撑宽 —— 必须包住，
    // 否则它会污染「整页能不能左右晃」这个唯一重要的判据。
    `<section style="padding:16px;font-size:15px;line-height:1.75;color:#333">` +
    `<section style="font-size:17px;font-weight:600;margin:28px 0 12px">A. 逐项声明（属性存活自检，不用回答）</section>` +
    `<section style="overflow:hidden">${table}</section>` +
    `<section style="font-size:17px;font-weight:600;margin:24px 0 12px">B. 真实渲染产物（原语 + 竖排字 + v5 三件）</section>` +
    `<section data-probe="real">${rendered.html}</section>` +
    `</section>`

  const title = `[probe] 版式原语 v5（竖向折叠 / 图片比例 / 图上叠字） ${new Date().toISOString().slice(0, 16)}`

  // 先本地量，再发：本地数字只能说明浏览器语义，不能当读者端结论。
  const local = await measureLocally(content)
  const vp = local.data.viewport
  console.log('\n[本地 375×812] 一屏高度（三块并排，底边差 1px 也算不同值）：')
  console.log(`  viewport   ${vp.w}×${vp.h}px`)
  for (const cell of local.data.trio) console.log(`  ${cell.unit.padEnd(9)} ${cell.w}×${cell.h}px`)
  console.log(`  → 文档 scrollWidth=${local.data.doc.scrollWidth}px（视口 ${vp.w}px；A 段已用 overflow:hidden 包住）`)

  const fold = local.data.fold
  console.log('\n[本地 375×812] F 折叠：')
  if (!fold?.found) {
    console.log('  ❌ 找不到滚动容器（height 没生效？）')
  } else {
    console.log(
      `  容器高 ${fold.clientHeight}px / 内容高 ${fold.scrollHeight}px → 框内可滚 ${fold.maxScroll}px；` +
        `${fold.display}，overflow ${fold.overflowY}·${fold.overflowX}，border-radius ${fold.borderRadius}`,
    )
  }

  console.log('\n[本地 375×812] G 图片比例（声明值 = 宽/高）：')
  for (const [i, img] of local.data.images.entries()) {
    const parts = img.declared.split('/').map((s) => Number(s.trim()))
    const declared = parts.length === 2 && (parts[1] ?? 0) > 0 ? (parts[0] ?? 0) / (parts[1] ?? 1) : null
    console.log(
      `  G${i + 1}: 盒子 ${img.boxW}×${img.boxH}（比例 ${img.boxRatio}），声明 ${img.declared}（${declared === null ? '无' : declared.toFixed(3)}），` +
        `原图 ${img.naturalRatio}，object-fit ${img.objectFit}`,
    )
  }

  console.log('\n[本地 375×812] H 图上叠字（背景层：第一层画在最上面）：')
  for (const [i, hero] of local.data.heroes.entries()) {
    console.log(
      `  H${i + 1}: 层序 [${hero.layers.join(' → ')}]，background-size ${hero.backgroundSize}，` +
        `justify-content ${hero.justify}，字色 ${hero.color}`,
    )
  }
  console.log(
    `\n[本地] edge="screen" 输出 margin-left:-${edgeScreenBleed}px（= 主题页边距 ${pagePaddingH} + READER_CHROME_PX ${READER_CHROME_PX}；安全阀 ${MAX_SAFE_BLEED}px）`,
  )
  console.log(`  本地 HTML：${local.file}`)

  const result = await publishDraft(client, { title, content, resolveLocal: resolveLocalAsset })
  console.log('[probe] 草稿已写入，media_id =', result.media_id)
  console.log(`[probe] 已搬运图片 ${result.uploadedImages.length} 张（失败 ${result.failedImages?.length ?? 0}）`)
  if (result.failedImages?.length) console.log('[probe] 未搬运的图片：', result.failedImages.map((f) => f.src))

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
    for (const [prop, needle] of Object.entries(c.expectContains ?? {})) {
      total += 1
      const actual = style?.[prop]
      const match = typeof actual === 'string' && actual.replace(/\s+/g, '').includes(needle.replace(/\s+/g, ''))
      if (match) {
        survived += 1
        parts.push(`${prop} 含 ${needle} ✓`)
      } else {
        ok = false
        parts.push(`${prop}=${actual === undefined ? '（被删）' : actual} ✗ 期望含 ${needle}`)
      }
    }
    console.log(`  ${ok ? '✅' : '❌'} ${c.key.padEnd(12)} ${c.label}`)
    console.log(`       ${parts.join(' | ')}`)
  }
  console.log(`\n[A] 属性级：${survived}/${total} 保留\n`)

  console.log('[B] 真实产物逐属性对比（本地渲染 → draft/get）：')
  const before = collectSwx(rendered.html)
  // 只比 B 段：F/G/H 那几段也是同一批组件，按文档顺序会串位，所以从 data-probe="real" 之后开始收。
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
        else if (normalizeStyleValue(got[prop]) !== normalizeStyleValue(value)) {
          changed.push(`${prop}: ${value} → ${got[prop]}`)
        }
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
  const strip = swxSlice(stored, 'hscroll')
  if (!strip) {
    console.log('  ❌ 取回正文里找不到 :::hscroll 产物')
  } else {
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

  console.log('\n[F] 折叠（:::fold）逐条核对：')
  const foldStrip = swxSlice(stored, 'fold')
  const foldChecks = [
    ['overflow-y:auto', '框内竖向可滚'],
    ['overflow-x:hidden', '不拉出横向滚动'],
    ['height:200px', '固定折叠高度'],
    ['display:inline-block', '滚动容器 inline-block（hscroll v2 同构）'],
    ['vertical-align:top', '滚动容器 vertical-align'],
    ['transform:translateZ(0)', '渐隐层抬层叠上下文（否则画在文字下面）'],
    ['pointer-events:none', '渐隐层不吃触摸'],
    ['linear-gradient', '底边渐隐'],
    ['向上滑动查看剩余名单', '提示文案'],
  ]
  for (const [needle, label] of foldChecks) {
    console.log(`  ${foldStrip.includes(needle) ? '✅' : '❌'} ${label}（${needle}）`)
  }
  // 反面断言：滚动容器上不能有圆角（会把内容按圆角裁掉）。
  const scrollerStyle = /display:inline-block;width:100%;vertical-align:top;([^"]*)"/.exec(foldStrip)?.[1] ?? ''
  console.log(`  ${scrollerStyle.includes('border-radius') ? '❌ 滚动容器上出现了 border-radius' : '✅ 滚动容器无 border-radius'}`)

  console.log('\n[G] 图片比例（:::image{aspect}）逐条核对：')
  const gChecks = [
    ['aspect-ratio:9/16', 'G1 9:16'],
    ['aspect-ratio:4/3', 'G2 4:3'],
    ['aspect-ratio:1/1', 'G3 1:1'],
    ['object-fit:cover', 'object-fit 保留（否则图会被拉变形）'],
  ]
  for (const [needle, label] of gChecks) {
    console.log(`  ${stored.replace(/\s+/g, '').includes(needle) ? '✅' : '❌'} ${label}（${needle}）`)
  }
  const aspectCount = (stored.match(/aspect-ratio:/g) ?? []).length
  console.log(`  （取回正文里 aspect-ratio 出现 ${aspectCount} 次：G 段 3 次 + B 段 1 次 + 组件内 screen/hero 的另算）`)

  console.log('\n[H] 图上叠字（:::hero）逐条核对：')
  const heroStrip = swxSlice(stored, 'hero')
  const heroChecks = [
    ['background-size:cover', '背景图铺满'],
    ['background-position:center', '背景图居中'],
    ['background-repeat:no-repeat', '不重复平铺'],
    ['justify-content:flex-end', '文字靠底部（align=end）'],
    ['min-height:360px', '高度生效'],
    ['linear-gradient(tobottom', '压暗层在（线性渐变）'],
  ]
  for (const [needle, label] of heroChecks) {
    console.log(`  ${heroStrip.includes(needle) ? '✅' : '❌'} ${label}（${needle}）`)
  }
  // 层序：background-image 里 linear-gradient 必须出现在 url 之前（第一层画在最上面）。
  const bgValue = /background-image:([^;"]+)/.exec(heroStrip)?.[1] ?? ''
  const gradAt = bgValue.indexOf('linear-gradient')
  const urlAt = bgValue.indexOf('url(')
  console.log(
    `  ${gradAt !== -1 && urlAt !== -1 && gradAt < urlAt ? '✅' : '❌'} 层序：渐变在 url 之前（gradient@${gradAt} url@${urlAt}）`,
  )
  console.log(`  ${heroStrip.includes('background-color') ? '✅' : '❌'} 有兜底底色（图加载不出来时不留白）`)

  const positionCount = (stored.match(/(?:^|[;\s])position\s*:/g) ?? []).length
  console.log(`\n[全局] 取回正文里 position 声明出现 ${positionCount} 次（含对照组，对照组那处也被删，所以正常就是 0）`)
  const importantCount = (stored.match(/!important/g) ?? []).length
  console.log(`[全局] 取回正文里 !important 出现 ${importantCount} 次`)
  // 关浏览器：preview 的 Browser 是进程级单例，不关进程不会退。
  await closePreviewBrowser()
}

main().catch(async (error) => {
  console.error('[probe] 失败：', error)
  await closePreviewBrowser().catch(() => {})
  process.exitCode = 1
})
