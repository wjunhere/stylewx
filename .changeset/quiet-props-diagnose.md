---
'@stylewx/components': patch
---

参数名写错不再静默失效：`:::名字{参数}` 里出现 catalog 没有的参数键时产出一条 **warning** 诊断（不进 error、不拦发布），信息里带组件名、参数名与该组件的合法参数列表。`style`（实例级覆盖）、自定义组件、旧语法别名三类合法写法不报。

同批新增文档 ↔ catalog 参数漂移闸门 `pnpm check:skill-params`（`scripts/ci/check-skill-params.mjs`）：把 `SKILL.md` / `references/*.md` 里的 `:::名字{参数}` 与 `packages/components/src/catalog.ts` 逐字比对，不一致就 `exit 1` 并指出 `文件:行`。渲染产物字节不变。
