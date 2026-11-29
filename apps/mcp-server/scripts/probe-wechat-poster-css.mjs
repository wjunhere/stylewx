/**
 * 版式原语实测：微信草稿 API 对「海报式版面」所需 CSS 的取舍。
 *
 * 为什么要单独跑一遍：海报感靠三件确定性手法（负外边距 / z-index / flex 权重），
 * 社区经验只能证明「编辑器里看得见」，不能证明「draft/get 之后还在」。html 里
 * 出现 `position` 一律不可用（已知被过滤），所以任何「用绝对定位做版式」的方案都免谈；
 * 但负外边距、层叠顺序这些**没有实测过**的，必须实测。
 *
 * 做法（三段，同一条草稿）：
 *   A. 逐项声明表：每个声明单独放在一个 `data-probe="k"` 块里，读回后逐属性核对；
 *   B. 真实产物：用新原语渲染一小段海报版面，读回后**按 data-swx 逐个元素对比声明**，
 *      看哪些声明被丢、被改、被裁剪；
 *   C. 横向画廊：滚动容器 / 超宽 track / 子项定宽、遮挡渐变的负 margin 逐条核对。
 *
 * 运行：STYLEWX_WORKSPACE=B:/stylewx-workspace node apps/mcp-server/scripts/probe-wechat-poster-css.mjs
 * 前置：先跑 `node assets-src/poster-demo.mjs` 生成 `articles/poster-demo/strip-*.png`。
 *      为什么不用外链占位图：实测 `relocate:false` 时微信会把外链 `<img>` **整条删掉**，
 *      于是“图片样式存活”这项就无从核对；改成真上传（本地图 → 素材库 → mmbiz.qpic.cn）
 *      才是生产里真实走的那条路。
 *
 * 注意：会真实写入一条测试草稿（标题带 [probe] 前缀）到公众号草稿箱。
 */
import { existsSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { loadConfigFromEnv, WeChatClient, publishDraft } from '@stylewx/publisher'
import { renderPreview } from '@stylewx/service'
import { getPresetTheme } from '@stylewx/theme'
import { articlesDir, readEnvFile } from '../../../assets-src/paths.mjs'

// 凭据只从工作区 .env 取（不进仓库）；已有的环境变量优先。
for (const [k, v] of Object.entries(readEnvFile())) if (!(k in process.env)) process.env[k] = v

/** 画廊配图（demo 脚本生成）：本地路径 → 真上传，避面外链被删。 */
const IMAGE_DIR = join(articlesDir(), 'poster-demo')
const GALLERY = [1, 2, 3, 4].map((n) => `poster-demo/strip-${n}.png`)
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

/** B. 真实产物：用新原语拼一小段海报版面。 */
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
:::hscroll{scroll="true" item="64" space="12"}
![一](poster-demo/strip-1.png)
![二](poster-demo/strip-2.png)
![三](poster-demo/strip-3.png)
![四](poster-demo/strip-4.png)
:::
`

function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function caseHtml(c) {
  const inner = c.inner ? `<section style="${escapeHtml(c.inner)}">横向画廊内层</section>` : '内容'
  return `<section data-probe="${c.key}"><section style="${escapeHtml(c.style)}">${inner}</section></section>`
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

  const table = CASES.map(caseHtml).join('\n')
  const content =
    `<section style="padding:16px;font-size:15px;line-height:1.75;color:#333">` +
    // 首行横幅：这条草稿对应哪个实现，开稿就能看到，不用猜。
    `<section style="border:2px solid #D32F2F;padding:10px 12px;margin-bottom:16px;font-size:14px;line-height:1.7">` +
    `<strong>本稿 = :::hscroll v2</strong>（inline-block 轨道 + max-width:N% !important，与真机可滑的已发布文章同构）。` +
    `v1（flex 轨道、无 max-width）真机不滑，已废弃。结构说明见 docs/design/poster-layout.md §35.10。</section>` +
    `<section style="font-size:17px;font-weight:600;margin-bottom:12px">A. 逐项声明</section>` +
    table +
    `<section style="font-size:17px;font-weight:600;margin:24px 0 12px">B. 真实渲染产物</section>` +
    `<section data-probe="real">${rendered.html}</section>` +
    `</section>`

  // 标题带宽标识：草稿箱里一眼能分辨哪条对应哪个实现（v1 = flex 轨道，真机不滑；v2 = inline-block）。
  const title = `[probe] 版式原语 v2（inline-block 画廊） ${new Date().toISOString().slice(0, 16)}`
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
  const after = collectSwx(stored)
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

  const positionCount = (stored.match(/position\s*:/g) ?? []).length
  console.log(`\n[B] 取回正文里 position 声明出现 ${positionCount} 次（含对照组 1 处，其余应为 0）`)
  const importantCount = (stored.match(/!important/g) ?? []).length
  console.log(`[B] 取回正文里 !important 出现 ${importantCount} 次`)
}

main().catch((error) => {
  console.error('[probe] 失败：', error)
  process.exitCode = 1
})
