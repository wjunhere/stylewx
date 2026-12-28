#!/usr/bin/env node
/**
 * 微信草稿只读核对 CLI（L3）。
 *
 * 用法：
 *   node scripts/compat/wechat/verify.mjs --dir <DIR> [--out <wechat.json>]
 *   node scripts/compat/wechat/verify.mjs --dir <DIR> --readback <真实读回.html|.json> \
 *     [--draft-id <既有草稿ID>] [--case <id> ...]
 *   node scripts/compat/wechat/verify.mjs --dir <DIR> --readback-map <map.json> \
 *     [--draft-id <既有草稿ID>] [--case <id> ...]
 *
 * 约束：本工具绝不访问微信 API/浏览器/凭据；读回内容只能由调用者显式提供本地文件。
 * `--draft-id` 只筛选/核对本地快照文件名或 JSON 元数据，不向微信查询；该能力未经真实读回实测。
 * 读回文件支持：
 *   - HTML 片段/整页（draft/get 的 content 或浏览器读回的正文 DOM）
 *   - JSON：`draft/get` 原始响应（news_item[0].content / media_id / title）或
 *     `{ content|html, draftId|media_id, title, fetchedAt, source }`
 * 没有真实读回的 case 输出 `untested`，不伪造 pass。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { redactSensitive, runVerification } from './lib.mjs'

function usage() {
  console.log(`stylewx 微信草稿只读核对（L3）

用法:
  node scripts/compat/wechat/verify.mjs --dir <DIR> [选项]

必填:
  --dir <DIR>                含 manifest.json 的目录（cases[].html 相对该目录）

只读读回来源（最多选一种；都不给则全部 untested）:
  --readback <FILE>          单份真实读回（HTML/JSON），同份稿件按组件逐个比对
  --readback-dir <DIR>       按 <case-id>.<html|json> 或 <draft-id>.<html|json> 查找
  --readback-map <FILE>      JSON map：{ "<case-id>": "<相对path>" | {file,draftId} }
                             或 { cases: [{ id, file, draftId? }] }

其它:
  --manifest <FILE>          默认 <DIR>/manifest.json
  --out <FILE>               默认 <DIR>/wechat.json；不得与 manifest / 样刊 HTML / 读回输入同路径
  --case <ID>                只核对指定 case（可重复 / 逗号分隔）
  --draft-id <ID>            只筛选/核对本地快照文件名或元数据（不访问微信；尚未经真实读回验证；只输出脱敏哈希）
  --layer-dir <DIR>          相对于该目录记录证据里的读回路径（默认 --dir）
  --require-readback         存在 untested 时退出码 1（默认仅 fail 退出 1）
  --help                     显示本帮助

退出码: 0 无 fail；1 存在 fail（或 --require-readback 下有 untested）；2 参数/manifest 错误。
`)
}

function parseArgs(argv) {
  const options = { caseIds: [] }
  const takeValue = (flag, index) => {
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} 需要一个参数`)
    return value
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') return { help: true }
    if (arg === '--require-readback') { options.requireReadback = true; continue }
    if (arg.startsWith('--')) {
      const flag = arg
      const value = takeValue(flag, i)
      i += 1
      if (flag === '--dir') options.dir = value
      else if (flag === '--manifest') options.manifest = value
      else if (flag === '--out') options.out = value
      else if (flag === '--readback') options.readback = value
      else if (flag === '--readback-dir') options.readbackDir = value
      else if (flag === '--readback-map') options.readbackMap = value
      else if (flag === '--draft-id') options.draftId = value
      else if (flag === '--layer-dir') options.layerDir = value
      else if (flag === '--case') {
        for (const part of value.split(',').map((s) => s.trim()).filter(Boolean)) options.caseIds.push(part)
      } else throw new Error(`未知参数：${flag}`)
      continue
    }
    throw new Error(`无法识别的参数：${arg}`)
  }
  if (!options.dir) throw new Error('缺少必填参数 --dir <DIR>')
  const sources = [options.readback, options.readbackDir, options.readbackMap].filter(Boolean)
  if (sources.length > 1) throw new Error('--readback / --readback-dir / --readback-map 只能选一种')
  if (options.draftId !== undefined && !String(options.draftId).trim()) throw new Error('--draft-id 不能为空')
  return options
}

function main() {
  let options
  try {
    options = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`✖ ${redactSensitive(error.message)}`)
    usage()
    process.exit(2)
  }
  if (options.help) {
    usage()
    return
  }

  const outPath = options.out ? resolve(options.out) : join(resolve(options.dir), 'wechat.json')
  let result
  try {
    result = runVerification({
      dir: resolve(options.dir),
      manifest: options.manifest ? resolve(options.manifest) : undefined,
      layerDir: options.layerDir ? resolve(options.layerDir) : undefined,
      readback: options.readback,
      readbackDir: options.readbackDir,
      readbackMap: options.readbackMap,
      draftId: options.draftId,
      caseIds: options.caseIds,
      out: outPath,
    })
  } catch (error) {
    console.error(`✖ ${redactSensitive(error instanceof Error ? error.message : String(error))}`)
    process.exit(2)
  }

  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, result.json, 'utf8')

  const { summary } = result
  console.log(`[wechat] 核对 ${summary.total} 个 case：pass=${summary.pass} warn=${summary.warn} fail=${summary.fail} untested=${summary.untested}`)
  for (const item of result.report.cases) {
    const suffix = item.status === 'untested' ? ` (${item.readback?.reason ?? 'no-readback'})` : ''
    console.log(`  ${item.status.toUpperCase().padEnd(8)} ${item.id} · ${item.component} · ${item.title}${suffix}`)
    if (item.status === 'fail') {
      for (const check of item.checks ?? []) {
        if (check.status !== 'fail') continue
        const rules = [...(check.failures ?? []), ...(check.detail?.reason ? [{ rule: check.detail.reason }] : [])]
          .map((x) => x.rule ?? x.message ?? 'failed')
          .filter(Boolean)
        console.log(`      - ${check.name}: ${rules.slice(0, 4).join(', ')}${rules.length > 4 ? '…' : ''}`)
      }
    }
  }
  console.log(`[wechat] 证据已写入：${outPath}`)

  if (summary.fail > 0) process.exit(1)
  if (options.requireReadback && summary.untested > 0) process.exit(1)
}

main()
