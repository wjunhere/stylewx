#!/usr/bin/env node
/**
 * check-skill-params.mjs —— 文档 ↔ catalog 参数漂移闸门（`pnpm check:skill-params`）。
 *
 * 为什么需要：`:::名字{参数}` 的参数名**写错是完全静默的** —— 不报错、不拦发布、只是没效果。
 * `packages/components/src/catalog.ts` 是参数名的唯一事实来源，而 SKILL.md / references/*.md
 * 是**手抄副本**。上次补版式原语时，一个临时脚本才发现 8 处简写会翻车；那脚本没进门禁，
 * 于是下一次改组件还是会漂。这个文件就是把它钉住。
 *
 * 判据（和 `parse.ts` 的解析器同源，闸门看到的键必须与渲染器看到的完全一致）：
 *   · `:::名字{...}` —— 名字必须存在；参数键必须在 catalog 的 props 里（`style` 除外）→ 不一致 **exit 1**
 *   · `:::名字` 裸提及 —— 名字不在 catalog 里只算**警告**：用户/品牌自定义组件本来就是
 *     `:::ink-stat` 这种本地组件，仓库不可能认识它们。写成 `{...}` 才是「我在用这个组件」。
 *
 * 跑法：
 *   node scripts/ci/check-skill-params.mjs                # 查 SKILL.md + references/*.md
 *   node scripts/ci/check-skill-params.mjs --scan <路径>   # 体检任意 .md（examples/、文章工作区）
 *   node scripts/ci/check-skill-params.mjs --json          # 机读输出
 * 退出码：0 通过 / 1 有错 / 2 拿不到 catalog（先跑 `pnpm build`）。
 *
 * `--scan` 会额外装**本地自定义组件库**（`~/.stylewx/components.json`）：文章里的品牌组件
 * （`:::hip-head-a`）是合法写法，不装就会全判成「组件不存在」。默认的仓库文档模式**不装**——
 * CI 机器上没有组件库，行为不能依赖本机。
 *
 * 为什么读 dist 而不是直接读 catalog.ts：本脚本是纯 Node，不认识 TypeScript。
 * CI 里这一步排在 Build 之后，所以 dist 一定是新的；本地改完 catalog.ts 忘了 build 会给出提示。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const REPO = resolve(dirname(SCRIPT_PATH), '../..')
const COMPONENTS_DIST = join(REPO, 'packages/components/dist')
const CATALOG_DIST = join(COMPONENTS_DIST, 'catalog.js')
const RENDER_DIST = join(COMPONENTS_DIST, 'render.js')
const USER_COMPONENT_DIST = join(COMPONENTS_DIST, 'user-component.js')
const CATALOG_SRC = join(REPO, 'packages/components/src/catalog.ts')
const SKILL_DIR = join(REPO, '.agents/skills/stylewx-article')

/** 默认要守的文档：SKILL.md + references/*.md（这些是 agent 真正会读的说明书）。 */
export function defaultDocs() {
  const refs = join(SKILL_DIR, 'references')
  const files = [join(SKILL_DIR, 'SKILL.md')]
  if (existsSync(refs)) {
    for (const name of readdirSync(refs).sort()) {
      if (name.endsWith('.md')) files.push(join(refs, name))
    }
  }
  return files
}

/** 实例级样式覆盖：任何组件都能写 `style="a:b;c:d"`，不是「未知参数」（见 overrides.ts）。 */
const INSTANCE_STYLE_PROP = 'style'

/**
 * 从一段 Markdown 里取出所有 `:::名字` / `:::名字{参数}` 引用。
 *
 * 正则与 `parse.ts` 的 `OPEN_RE` / `parseProps` 保持一致 —— 闸门必须按**渲染器的眼光**看文档，
 * 否则两边对同一个写法会得出不同结论（例如 `pad="52px 0"` 里的 `px` 不是参数名，
 * 因为带引号的值被整段吃掉了）。
 *
 * @returns {{ line: number, name: string, braced: boolean, keys: string[] }[]}
 */
export function parseDirectives(text) {
  const out = []
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line.includes(':::')) continue
    const open = /:{3,}\s*([a-zA-Z][a-zA-Z0-9-]*)\s*(?:\{([^}]*)\})?/g
    let m
    while ((m = open.exec(line)) !== null) {
      const inner = m[2]
      const keys = []
      if (inner !== undefined) {
        const prop = /([a-zA-Z][a-zA-Z0-9-]*)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s"']+)))?/g
        let p
        while ((p = prop.exec(inner)) !== null) keys.push((p[1] ?? '').toLowerCase())
      }
      out.push({ line: i + 1, name: (m[1] ?? '').toLowerCase(), braced: inner !== undefined, keys })
    }
  }
  return out
}

/**
 * 比对一批文档与 catalog。
 *
 * @param {{ file: string, text: string }[]} docs 文件路径（用于报错定位）+ 内容
 * @param {{ props: Map<string, string[]>, aliases: Record<string, string>, user?: Map<string, string[]> }} catalog
 *   `user` 是本地自定义组件库（`~/.stylewx/components.json`）：只有 --scan 体检文章时才装，
 *   CI 里没有用户组件库，行为不能依赖它。
 * @returns {{ errors: object[], warnings: object[], stats: object }}
 */
export function checkDocs(docs, catalog) {
  const errors = []
  const warnings = []
  const user = catalog.user ?? new Map()
  const stats = { directives: 0, props: 0, files: docs.length }

  const builtinPropsOf = (name) => catalog.props.get(catalog.aliases[name] ?? name)

  for (const doc of docs) {
    for (const d of parseDirectives(doc.text)) {
      stats.directives += 1
      stats.props += d.keys.length
      const legal = builtinPropsOf(d.name)

      if (!legal) {
        const userProps = user.get(d.name)
        if (userProps) {
          // 自定义组件：props 来自组件定义（模板里 {{x}} 引用的 + defaults 声明的），不归 catalog 管
          const allowed = new Set([...userProps, INSTANCE_STYLE_PROP])
          for (const key of d.keys) {
            if (allowed.has(key)) continue
            warnings.push({
              file: doc.file,
              line: d.line,
              kind: 'prop',
              name: d.name,
              prop: key,
              message:
                `自定义组件 :::${d.name} 没用到参数「${key}」（模板与 defaults 里都没有）。` +
                `它声明/用到的参数：${userProps.join(' / ') || '（无）'}。`,
            })
          }
          continue
        }

        const hint =
          '合法组件见 list_components；若这是你的**自定义组件**，默认 lean 下应通过 brand_save.components 归档，full 模式可用 save_component 存到本地组件库。'
        const message = `组件「${d.name}」不在内置目录里（也不是旧语法别名）。${hint}`
        // 带 `{...}` = 真在用它 → 错；裸提及 = 可能只是在讲品牌/自定义组件 → 只提醒
        const bucket = d.braced ? errors : warnings
        bucket.push({ file: doc.file, line: d.line, kind: 'component', name: d.name, message })
        continue
      }

      const allowed = new Set(legal)
      for (const key of d.keys) {
        if (key === INSTANCE_STYLE_PROP || allowed.has(key)) continue
        errors.push({
          file: doc.file,
          line: d.line,
          kind: 'prop',
          name: d.name,
          prop: key,
          message:
            `:::${d.name} 没有参数「${key}」。` +
            `合法参数：${legal.join(' / ')}（另有实例级 style）。` +
            '参数名一律小写，多个词用连字符。',
        })
      }
    }
  }

  return { errors, warnings, stats }
}

/** 加载 catalog（dist 里的编译产物，唯一事实来源）。 */
export async function loadCatalog() {
  if (!existsSync(CATALOG_DIST) || !existsSync(RENDER_DIST)) {
    console.error('check-skill-params: 找不到 packages/components/dist —— 先跑 `pnpm build`。')
    return undefined
  }
  // 本地改完 catalog.ts 忘了 build 会拿旧表比对，宁可先说一句（CI 里 build 在前，不会触发）
  if (existsSync(CATALOG_SRC) && statSync(CATALOG_SRC).mtimeMs > statSync(CATALOG_DIST).mtimeMs) {
    console.error('check-skill-params: 提示 —— catalog.ts 比 dist 新，比对的是旧表，建议先 `pnpm build`。')
  }
  const [{ COMPONENT_CATALOG }, { COMPONENT_ALIASES }] = await Promise.all([
    import(pathToFileURL(CATALOG_DIST).href),
    import(pathToFileURL(RENDER_DIST).href),
  ])
  const props = new Map()
  for (const spec of COMPONENT_CATALOG) {
    if (spec.props?.length) props.set(spec.name, spec.props.map((p) => p.name))
  }
  return { props, aliases: COMPONENT_ALIASES }
}

/**
 * 本地组件库文件（与 `service/src/component-store.ts` 同一份，`STYLEWX_COMPONENTS_PATH` 可覆盖）。
 */
function userComponentFile() {
  return process.env.STYLEWX_COMPONENTS_PATH ?? join(homedir(), '.stylewx', 'components.json')
}

/**
 * 读本地自定义组件库 → 组件名 → 它真正用到的参数名（模板里的 `{{x}}` + defaults）。
 *
 * 只在 `--scan` 体检文章时用：真文章里 `:::hip-head-a` 这种品牌组件是合法的，
 * 不装这份表就会把它们全判成「组件不存在」—— 体检工具当场变成假警报。
 * CI 跑的是仓库文档（不能依赖某台机器的组件库），所以默认不装。
 */
export async function loadUserComponents() {
  const file = userComponentFile()
  if (!existsSync(file) || !existsSync(USER_COMPONENT_DIST)) return new Map()
  const { templatePropNames } = await import(pathToFileURL(USER_COMPONENT_DIST).href)
  const data = JSON.parse(readFileSync(file, 'utf8'))
  const arr = Array.isArray(data) ? data : (data.components ?? [])
  const out = new Map()
  for (const c of arr) {
    if (!c || typeof c.name !== 'string' || typeof c.template !== 'string') continue
    const names = new Set(templatePropNames(c.template))
    for (const key of Object.keys(c.defaults ?? {})) names.add(key.toLowerCase())
    out.set(c.name, [...names])
  }
  return out
}

/** 递归收集 .md（跳过 node_modules / .git）。 */
export function collectMarkdown(target) {
  if (!existsSync(target)) return []
  const stat = statSync(target)
  if (stat.isFile()) return [target]
  const out = []
  for (const name of readdirSync(target).sort()) {
    if (name === 'node_modules' || name === '.git') continue
    out.push(...collectMarkdown(join(target, name)))
  }
  return out.filter((f) => f.endsWith('.md'))
}

function readDocs(files) {
  return files.map((file) => {
    // 仓内文件给相对路径（好读好 grep）；--scan 喂进来的仓外文章保留原路径
    const rel = relative(REPO, file)
    const shown = rel.startsWith('..') ? file : rel
    return { file: shown.replace(/\\/g, '/'), text: readFileSync(file, 'utf8') }
  })
}

function printFindings({ errors, warnings, stats }) {
  for (const e of errors) {
    console.log(`  ✗ ${e.file}:${e.line}  ${e.message}`)
  }
  for (const w of warnings) {
    console.log(`  ! ${w.file}:${w.line}  ${w.message}`)
  }
  console.log(
    `\n扫了 ${stats.files} 个文件、${stats.directives} 处 ::: 引用（${stats.props} 个参数）：` +
      `${errors.length} 处错、${warnings.length} 处警告。`,
  )
}

export async function main(argv) {
  const json = argv.includes('--json')
  const scanAt = argv.indexOf('--scan')
  const targets = scanAt === -1 ? [] : argv.slice(scanAt + 1).filter((a) => !a.startsWith('--'))
  const scanMode = scanAt !== -1

  const catalog = await loadCatalog()
  if (!catalog) return 2

  const files = scanMode ? targets.flatMap((t) => collectMarkdown(resolve(t))) : defaultDocs()
  if (files.length === 0) {
    console.error('check-skill-params: 没有找到要检查的 .md 文件。')
    return 2
  }

  // 体检文章时把本地自定义组件库一起装上：品牌组件（:::hip-head-a）是合法的
  if (scanMode) catalog.user = await loadUserComponents()

  const result = checkDocs(readDocs(files), catalog)

  if (json) {
    console.log(JSON.stringify(result, null, 2))
  } else if (scanMode) {
    console.log(`体检 ${files.length} 个 Markdown（examples/ 与文章工作区都可以喂进来）：`)
    if (catalog.user.size) console.log(`  自定义组件库：${catalog.user.size} 个（${userComponentFile()}）`)
    printFindings(result)
  } else {
    printFindings(result)
    if (result.errors.length === 0) {
      console.log('文档参数漂移校验通过 ✔')
    } else {
      console.log('\n文档里的参数名与 catalog.ts 不一致（上面的行号）。')
      console.log('  · 参数名写错在渲染时是**静默失效**的，不会报错也不会拦发布 —— 所以在这里拦。')
      console.log('  · 合法参数以 packages/components/src/catalog.ts 为准；改文档，别改闸门。')
    }
  }

  return result.errors.length > 0 ? 1 : 0
}

// 被 import（单测）时不执行主流程：只有直接 `node scripts/ci/check-skill-params.mjs` 才跑。
if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  process.exitCode = await main(process.argv.slice(2))
}
