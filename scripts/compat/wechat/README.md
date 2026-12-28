# 微信草稿只读核对（L3）

把样刊原始 HTML 与**真实读回文件**按组件逐项对照，输出脱敏证据 `wechat.json`。
本工具**不访问微信、不读取凭据、不创建或修改草稿**；没有真实读回时，用例一律 `untested`。

## 输入

样刊目录 `DIR` 遵守共同约定：

```json
{ "version": 1, "cases": [{ "id": "card", "component": "card", "title": "卡片", "html": "cases/card/output.html", "staticStatus": "pass" }] }
```

`html` 必须相对 `DIR`，不得越界；`staticStatus` 取 `pass / warn / fail / untested`。
用例的 `component` 对应 HTML 里的 `data-swx` 标记；找不到标记时退化为整篇文档对比。

真实读回文件由调用者提供，支持：

- HTML 片段/整页（`draft/get` 的 `content` 或浏览器读回的正文 DOM）；
- JSON：`draft/get` 原始响应（`news_item[0].content`、`media_id`、`title`），
  或 `{ content|html, draftId|media_id, title, fetchedAt, source }`。

## 用法

```bash
pnpm build   # 依赖仓内构建产物（@stylewx/validator、@stylewx/theme）

# 无读回：只留存原始 HTML 基线与静态摘要，全部 untested
node scripts/compat/wechat/verify.mjs --dir <DIR> --out <DIR>/wechat.json

# 导入一份真实读回（整篇草稿快照，按组件逐个比对）
node scripts/compat/wechat/verify.mjs --dir <DIR> --readback <快照.html|.json> \
  --draft-id <既有草稿ID> --out <DIR>/wechat.json

# 按目录或 map 给不同用例指定读回（二选一）
node scripts/compat/wechat/verify.mjs --dir <DIR> --readback-dir <读回目录> \
  --draft-id <既有草稿ID> --case <id> --out <DIR>/wechat.json
node scripts/compat/wechat/verify.mjs --dir <DIR> --readback-map <map.json> \
  --case <id> --out <DIR>/wechat.json
```

`--readback-dir` 查找顺序：`<case-id>.{html,json}`、`<case-id>.readback.{html,json}`、
`<draft-id>.{html,json}`（共享快照）。同一 case 命中多个文件时直接报错，不猜。
`--draft-id` 只用于核对读回元数据/文件名与显式指定的既有草稿 ID 是否一致；本工具没有网络代码，
"按草稿 ID 读回"依赖外部只读快照落盘，工具不会自行调用微信接口。

## 检查与状态

- `structure`：关键标签计数（图片/SVG/animate/表格/代码块等）、`data-swx` 标记、`data-swx-props/src`、`id` 被剥离；
- `styles`：组件子树内联样式声明多重集，区分声明丢失、值改写、新增；URL 迁移到 `mmbiz` 等微信图床记为预期变换；
- `images`：`<img>` 与 SVG `<image>` 的数量、顺序、alt、src；外链/本地图片落到微信图床视为生产预期；
- `svg`：`<svg>`、`<animate>`、`viewBox`、SMIL 属性与图形数量；
- `text`：组件可见文本（归一化空白后）的哈希与长度，不输出正文原文；
- `metadata`：草稿 ID（脱敏比对）、标题、`leaf=` 计数、读回格式。

任一 `fail` → 用例 `fail`；否则有 `warn` → `warn`；全部通过 → `pass`；无真实读回 → `untested`。
退出码：`0` 表示无 `fail`（`--require-readback` 时 `untested` 也算 1）；`1` 表示存在 `fail`；`2` 表示参数/清单错误。

## 脱敏与局限

- 输出只含摘要、哈希、脱敏后的 URL（保留 host，路径/查询串替换为哈希）与声明差异；
  草稿 ID 一律 `sha256:` 前缀；落盘前做兜底扫描，发现凭据形态或本机用户路径直接失败。
- 读回文件只能是本地 `.html/.htm/.json`，拒绝远程地址、`.env`、超过 16MB 的文件。
- 真机渲染（微信 Android/iOS 客户端）、图片素材库实际可访问性、交互手势不在本工具范围；
  没有真实读回时不会把原始 HTML 自检当成微信侧通过证据。

## 自测

```bash
node --test scripts/compat/wechat/verify.test.mjs
```
