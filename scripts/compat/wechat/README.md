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

# 导入一份外部只读快照（整篇草稿，按组件逐个比对）
node scripts/compat/wechat/verify.mjs --dir <DIR> --readback <快照.html|.json> \
  --draft-id <既有草稿ID> --out <DIR>/wechat.json

# 按目录或 map 给不同用例指定本地快照（二选一）
node scripts/compat/wechat/verify.mjs --dir <DIR> --readback-dir <读回目录> \
  --draft-id <既有草稿ID> --case <id> --out <DIR>/wechat.json
node scripts/compat/wechat/verify.mjs --dir <DIR> --readback-map <map.json> \
  --case <id> --out <DIR>/wechat.json
```

`--readback-dir` 查找顺序：`<case-id>.{html,json}`、`<case-id>.readback.{html,json}`、
`<draft-id>.{html,json}`（共享快照）。同一 case 命中多个文件时直接报错，不猜。
`--draft-id` **只用于筛选/核对本地快照文件名或 JSON 元数据**，不发起微信请求；
本工具没有网络代码，"按草稿 ID 读回"必须由外部先落盘真实只读快照。
`--out` 不得与 `manifest`、样刊 HTML、map 或任何读回输入同路径，冲突时直接失败。

## 检查与状态

- `structure`：关键标签计数（图片/SVG/animate/表格/代码块等）、`data-swx` 标记、`data-swx-props/src`、`id` 被剥离；
- `styles`：组件子树内联样式声明多重集，区分声明丢失、值改写、新增；
- `images`：`<img>` 与 SVG `<image>` 的数量、顺序、alt、src；
- `svg`：`<svg>`、`<animate>`、`viewBox`、SMIL 属性与图形数量；
- `text`：组件可见文本（归一化空白后）的哈希与长度，不输出正文原文；
- `metadata`：草稿 ID（脱敏比对）、标题、`leaf=` 计数、读回格式。

任一 `fail` → 用例 `fail`；否则有 `warn` → `warn`；全部通过 → `pass`；无真实读回 → `untested`。
退出码：`0` 表示无 `fail`（`--require-readback` 时 `untested` 也算 1）；`1` 表示存在 `fail`；`2` 表示参数/清单/输入路径错误。

## 已实测与未实测能力

- 已实测：纯比较函数对仓内真实基线 HTML 的一致性与差异判定、原始 HTML 基线摘要、非法读回输入拒绝、
  输出路径保护、脱敏兜底扫描、无读回时 41 例样刊全部标 `untested`。
- **未实测**（仓库内没有真实微信读回快照，也不使用账号/外部接口）：
  真实 `draft/get` JSON 响应、浏览器通道读回、`--draft-id` 与微信侧草稿的关联、
  外链图片迁移到 `mmbiz` 图床的预期变换、微信端样式/图片/结构的真实保留情况。
  这些能力只在代码路径中存在，不能把 `pass` 当作微信侧已验证的结论。
- 真机渲染（微信 Android/iOS 客户端）、图片素材库可访问性与交互手势不在本工具范围。

## 脱敏与测试

- 输出只含摘要、哈希、脱敏后的 URL（保留 host，路径/查询串替换为哈希）与声明差异；
  草稿 ID 一律 `sha256:` 前缀；落盘前做兜底扫描，发现凭据形态或本机用户路径直接失败。
- 读回文件只能是本地 `.html/.htm/.json`，拒绝远程地址、`.env`、超过 16MB 的文件。
- 自测只使用仓内真实 HTML 做一致性/差异纯函数检查，以及非法输入、路径保护和脱敏负测；
  不构造微信成功响应，也不把原文当作真实读回证明成功。

```bash
node --test scripts/compat/wechat/verify.test.mjs
```
