#!/usr/bin/env node
/**
 * L1 兼容性样刊生成器。
 *
 * 用法：node scripts/compat/cases/generate.mjs --out DIR [--theme tech-minimal]
 *
 * 产物：
 *   DIR/manifest.json                契约清单 {version:1, cases:[{id,component,title,html,staticStatus}]}
 *   DIR/l1-report.json               静态层完整结果（按 id 关联）
 *   DIR/cases/<id>/input.md          真实输入 Markdown
 *   DIR/cases/<id>/output.html       生产内核渲染出的真实 HTML（未改写）
 *   DIR/cases/<id>/report.json       该用例的诊断、校验、样式/素材检查明细
 *
 * 本脚本只做 L1 静态层；浏览器/微信等后续层与集成脚本不在本文件范围内。
 */
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, parse, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileMarkdown } from '@stylewx/core'
import { getPresetTheme } from '@stylewx/theme'
import { validateHtml } from '@stylewx/validator'
import { buildCaseDefs } from './cases.mjs'
import { evaluateCase } from './checks.mjs'

const DEFAULT_THEME = 'tech-minimal'

function usage() {
  return [
    '用法: node scripts/compat/cases/generate.mjs --out DIR [--theme 主题名]',
    '',
    '  --out DIR       输出目录（必填；目录内只清理 cases/、manifest.json、l1-report.json）',
    `  --theme NAME    预置主题名（默认 ${DEFAULT_THEME}）`,
    '  --help          显示本帮助',
  ].join('\n')
}

function parseArgs(argv) {
  let out = ''
  let theme = DEFAULT_THEME
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') return { help: true, out, theme }
    if (arg === '--out' || arg === '--theme') {
      const value = argv[i + 1]
      if (!value || value.startsWith('--')) throw new Error(`${arg} 缺少参数值`)
      if (arg === '--out') out = value
      else theme = value
      i += 1
      continue
    }
    if (arg.startsWith('--out=')) {
      out = arg.slice('--out='.length)
      continue
    }
    if (arg.startsWith('--theme=')) {
      theme = arg.slice('--theme='.length)
      continue
    }
    throw new Error(`未知参数：${arg}`)
  }
  return { help: false, out, theme }
}

function prepareOutputDir(outArg) {
  if (!outArg) throw new Error('缺少必填参数 --out DIR')
  const outDir = resolve(outArg)
  const scriptDir = dirname(fileURLToPath(import.meta.url))
  const repoRoot = resolve(scriptDir, '../../..')
  const fsRoot = parse(outDir).root
  if (outDir === repoRoot || outDir === fsRoot) {
    throw new Error(`拒绝写入危险输出目录：${outDir}`)
  }
  if (existsSync(join(outDir, '.git'))) {
    throw new Error(`拒绝写入 git 仓库目录：${outDir}`)
  }
  if (outDir === resolve(outArg) && existsSync(outDir) && !statSync(outDir).isDirectory()) {
    throw new Error(`输出路径不是目录：${outDir}`)
  }
  mkdirSync(outDir, { recursive: true })
  rmSync(join(outDir, 'cases'), { recursive: true, force: true })
  rmSync(join(outDir, 'manifest.json'), { force: true })
  rmSync(join(outDir, 'l1-report.json'), { force: true })
  mkdirSync(join(outDir, 'cases'), { recursive: true })
  return outDir
}

function renderCase(markdown, theme) {
  try {
    const compiled = compileMarkdown(markdown, theme)
    const validation = validateHtml(compiled.html)
    return {
      html: compiled.html,
      diagnostics: compiled.diagnostics ?? [],
      validation,
      renderError: null,
    }
  } catch (error) {
    return {
      html: '',
      diagnostics: [],
      validation: { pass: false, issues: [] },
      renderError: error instanceof Error ? error.message : String(error),
    }
  }
}

function main() {
  let args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`generate: ${error instanceof Error ? error.message : String(error)}`)
    console.error(usage())
    process.exit(1)
  }
  if (args.help) {
    console.log(usage())
    return
  }
  let outDir
  try {
    outDir = prepareOutputDir(args.out)
  } catch (error) {
    console.error(`generate: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
  if (!args.theme) {
    console.error('generate: --theme 不能为空')
    process.exit(1)
  }
  const theme = getPresetTheme(args.theme)
  if (!theme) {
    console.error(`generate: 找不到预置主题「${args.theme}」`)
    process.exit(1)
  }

  const defs = buildCaseDefs()
  const manifestCases = []
  const results = {}
  const summary = { total: defs.length, pass: 0, warn: 0, fail: 0, untested: 0 }

  for (const def of defs) {
    const caseDir = join(outDir, 'cases', def.id)
    mkdirSync(caseDir, { recursive: true })
    const inputRel = `cases/${def.id}/input.md`
    const htmlRel = `cases/${def.id}/output.html`
    const reportRel = `cases/${def.id}/report.json`
    const inputPath = join(outDir, inputRel)
    const htmlPath = join(outDir, htmlRel)
    const reportPath = join(outDir, reportRel)

    writeFileSync(inputPath, def.markdown, 'utf8')
    const rendered = renderCase(def.markdown, theme)
    writeFileSync(htmlPath, rendered.html, 'utf8')

    const evaluated = evaluateCase({
      markdown: def.markdown,
      html: rendered.html,
      outDir,
      caseDir,
      diagnostics: rendered.diagnostics,
      validation: rendered.validation,
      renderError: rendered.renderError,
    })

    const report = {
      id: def.id,
      component: def.component,
      title: def.title,
      theme: args.theme,
      input: inputRel,
      html: htmlRel,
      staticStatus: evaluated.staticStatus,
      diagnostics: rendered.diagnostics,
      validation: rendered.validation,
      checks: evaluated.checks,
      errors: evaluated.errors,
      warnings: evaluated.warnings,
    }
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')

    manifestCases.push({
      id: def.id,
      component: def.component,
      title: def.title,
      html: htmlRel,
      staticStatus: evaluated.staticStatus,
    })
    results[def.id] = report
    summary[evaluated.staticStatus] += 1
  }

  const manifest = { version: 1, cases: manifestCases }
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

  const l1Report = {
    schemaVersion: 1,
    layer: 'L1-static',
    theme: args.theme,
    summary,
    results,
  }
  writeFileSync(join(outDir, 'l1-report.json'), `${JSON.stringify(l1Report, null, 2)}\n`, 'utf8')

  const failed = manifestCases.filter((item) => item.staticStatus === 'fail')
  console.log(
    `L1 样刊已生成：${manifestCases.length} 例（pass=${summary.pass} warn=${summary.warn} fail=${summary.fail} untested=${summary.untested}）→ ${outDir}`,
  )
  for (const item of failed) {
    console.log(`  [fail] ${item.id}: ${item.title}`)
  }
}

main()
