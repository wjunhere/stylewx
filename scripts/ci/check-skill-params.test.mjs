/**
 * `check-skill-params.mjs` 的自测。
 *
 * 闸门本身出错有两种代价，两头都要钉住：
 *   · 漏报 → 文档里的参数名继续漂，等于没做（item 51 就是靠人眼发现不了才留到现在）；
 *   · 误报 → 人被假警报追着改文档，最后把整条闸门关掉。
 *
 * 所以这里用**假文档 + 假 catalog**跑纯函数，不碰真仓库、不需要 `pnpm build`：
 * 真文档的检查由 CI 里紧接着的那步 `pnpm check:skill-params` 负责。
 *
 * 跑法：node --test scripts/ci/check-skill-params.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { checkDocs, parseDirectives } from './check-skill-params.mjs'

/** 假 catalog：故意包含多词参数（text-pad）与别名（warning → callout）。 */
const catalog = {
  props: new Map([
    ['card', ['title', 'tone', 'icon', 'variant', 'footer']],
    ['image', ['src', 'caption', 'caption-position', 'gap']],
    ['fold', ['height', 'fade', 'hint']],
    ['callout', ['type', 'title', 'icon']],
  ]),
  aliases: { warning: 'callout', info: 'callout' },
}

const doc = (text, file = 'fake.md') => [{ file, text }]
const run = (text, file) => checkDocs(doc(text, file), catalog)

test('参数名拼错 → 报错，带文件:行号与该组件的合法参数', () => {
  const { errors } = run('开头\n\n:::card{title="A" titel="B"}\n:::', 'SKILL.md')
  assert.equal(errors.length, 1)
  const [e] = errors
  assert.equal(e.kind, 'prop')
  assert.equal(e.file, 'SKILL.md')
  assert.equal(e.line, 3)
  assert.equal(e.prop, 'titel')
  assert.match(e.message, /:::card/)
  assert.match(e.message, /title \/ tone \/ icon \/ variant \/ footer/)
})

test('camelCase 参数名会被解析成小写 → 必须报，且提示连字符写法', () => {
  const { errors } = run(':::image{src="https://example.com/a.jpg" textPad="0"}\n:::')
  assert.equal(errors.length, 1)
  assert.equal(errors[0].prop, 'textpad')
  assert.match(errors[0].message, /连字符/)
})

test('引号里的值不会被当成参数名（pad="52px 0" 里的 px 不是参数）', () => {
  // 这是本闸门第一次试跑时自己踩的坑：按空格切词会把 px / CHAPTER 判成参数
  const { errors } = run(':::image{src="x" caption="52px 0"}\n:::')
  assert.deepEqual(errors, [])
})

test('合法参数、实例级 style、别名一律不报', () => {
  const text =
    ':::card{title="A" tone="primary" style="border-left-width:5px"}\n:::\n' +
    ':::image{src="x" caption-position="bar" gap="0"}\n:::\n' +
    ':::fold{height="200px" fade="56"}\n:::\n' +
    ':::warning{type="warn" title="注意"}\n:::\n' +
    ':::info{icon="!"}\n:::'
  const { errors, warnings } = run(text)
  assert.deepEqual(errors, [])
  assert.deepEqual(warnings, [])
})

test('带 {…} 的未知组件 → 报错（那是「我在用它」）', () => {
  const { errors, warnings } = run(':::heroo{aspect="16/9"}\n:::')
  assert.equal(warnings.length, 0)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].kind, 'component')
  assert.equal(errors[0].name, 'heroo')
})

test('裸提及的未知组件 → 只警告（用户/品牌自定义组件本来就长这样）', () => {
  const { errors, warnings } = run('数据对比 → `:::ink-stat` 这类数据条')
  assert.deepEqual(errors, [])
  assert.equal(warnings.length, 1)
  assert.equal(warnings[0].name, 'ink-stat')
})

test('同一个写错参数在多行出现 → 每处都定位到自己的行', () => {
  const { errors } = run(':::card{titel="A"}\n:::\n\n:::card{titel="B"}\n:::', 'a.md')
  assert.deepEqual(
    errors.map((e) => e.line),
    [1, 4],
  )
})

test('多个文件分别报，互不串行', () => {
  const { errors } = checkDocs(
    [
      { file: 'x.md', text: ':::card{titel="A"}\n:::' },
      { file: 'y.md', text: ':::image{srcc="b"}\n:::' },
    ],
    catalog,
  )
  assert.deepEqual(
    errors.map((e) => `${e.file}:${e.line}:${e.prop}`),
    ['x.md:1:titel', 'y.md:1:srcc'],
  )
})

test('自定义组件（--scan 装了本地组件库）：按组件定义的参数名比，不报名字、只报它真没用的参数', () => {
  const withUser = { ...catalog, user: new Map([['ink-stat', ['label', 'value']]]) }
  const { errors, warnings } = checkDocs(
    [
      {
        file: 'article.md',
        text: ':::ink-stat{label="房租" value="3200"}\n:::\n\n:::ink-stat{label="水电" valu="88"}\n:::',
      },
    ],
    withUser,
  )
  // 组件名认识 → 不报「组件不存在」
  assert.deepEqual(
    errors.filter((e) => e.kind === 'component'),
    [],
  )
  // 写错的参数按自定义组件的定义报，且只算警告（这是用户自己的组件）
  assert.deepEqual(warnings.map((w) => w.prop), ['valu'])
})

test('parseDirectives：4 个冒号的嵌套写法、布尔旗标、同段多个参数都能取到', () => {
  const [d] = parseDirectives('::::fold{height="200px" hint}')
  assert.equal(d.name, 'fold')
  assert.equal(d.braced, true)
  assert.deepEqual(d.keys, ['height', 'hint'])
})

test('parseDirectives：没有花括号的写法 braced=false，且不吞掉后面的正文', () => {
  const [d] = parseDirectives(':::hscroll 横向画廊')
  assert.equal(d.name, 'hscroll')
  assert.equal(d.braced, false)
  assert.deepEqual(d.keys, [])
})
