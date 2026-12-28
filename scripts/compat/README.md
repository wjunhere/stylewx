# StyleWX 兼容性矩阵集成入口

真实调用三个兼容层，生成离线可浏览的中文总矩阵与打包 zip。**不 mock、不伪造读回数据、不访问微信或外部账号。**

## 依赖

本入口依赖三个独立 PR 合并后的脚本（本分支只提交 `scripts/compat/run.mjs` 与本文档）：

- **#34** 微信草稿只读核对：`scripts/compat/wechat/verify.mjs`
- **#35** L1 样刊生成器与静态检查：`scripts/compat/cases/generate.mjs`
- **#36** L2 浏览器兼容层：`scripts/compat/browser/check.mjs`（需包含 UTF-8/长图截断口径的最新头）

运行前需要 `pnpm install && pnpm build`；L2 需要 Playwright 浏览器：
`pnpm exec playwright install chromium webkit`。

## 用法

```bash
node scripts/compat/run.mjs --out <输出目录>
```

- `--out DIR`：必填；输出 `L1/`、`hosted-sample/`、`L2-raw/`、`L2-hosted/`、`causal/`、`L3/`、`logs/`、`supplemental/`、`index.html`、`matrix.html`、`summary.json`。
  只清理上述自有产物。
- `--theme NAME`：L1 主题，默认 `tech-minimal`。
- `--zip FILE`：zip 路径，默认 `<out>.zip`（不得位于输出目录内部；需系统 `zip`）。
- `--no-zip`：跳过打包。
- `--fail-on-sample`：主矩阵/静态层有样刊 `fail` 时退出码 1；默认只有程序故障才非零。
- `--help`：帮助。

## 执行内容

1. **L1 静态层**：生成 41 例样刊与报告。L1 的真实样刊 `fail` 不会中止流程，继续跑 L2/L3 并出完整报告。
2. **L2 裸片段原始层（`L2-raw/`）**：按 L2 原样加载 L1 片段，保留 `charset_mojibake`、`screenshot_truncated` 等原始结果和长图截断标记；不把 WebKit 缺 charset 导致的乱码当作微信兼容结论。
3. **编码因果对照（`causal/`）**：取同一例 `component-image-card`，对比裸片段、**只加 `<meta charset="utf-8">` 但不加 doctype（保持 BackCompat）**、以及 UTF-8 标准宿主，输出 `causal/comparison.json` 与代表截图哈希。
4. **L2 主矩阵宿主层（`L2-hosted/`）**：集成层为每个 L1 片段生成 UTF-8 标准 HTML 宿主（`<!doctype html>` + `<meta charset="utf-8">` + `viewport`，**无修复 CSS**），把原始片段逐字节原样嵌入，文件与原文同目录以保持相对资源基准，并逐例核对原文 SHA-256。独立产出完整 41 例 × 5 视口 = 205 张截图。
5. **L3 微信只读核对**：不传读回文件，41 例全部 `untested / no-real-readback`；不访问微信、不读取凭据，不伪造快照。
6. **集成总矩阵**：核对三层用例 ID、205 张主矩阵视口原图与链接、宿主 `characterSet=UTF-8` / `compatMode=CSS1Compat` / 中文文本检查、真实外链占位与布局问题分类，产出 `index.html`（`matrix.html` 同内容）、`summary.json` 与 zip。

## 判定与口径

- **程序故障**：层脚本无法启动、退出码非 0、输出契约/截图/跨层 ID 不一致、宿主原文哈希或编码核验失败。写失败摘要并以非零退出码结束。
- **样刊问题**：L1/L2 的 `fail`/`warn`，如 `edge-long-token` 横向溢出、`edge-markdown-mix` 的禁用 `<input>`、示例外链占位等；记录在总矩阵，不当作程序故障。
- **编码问题**：裸片段在 WebKit 按 `windows-1252` 解码的乱码是宿主缺失编码声明导致，单列对照，不归为布局失败；主矩阵使用 UTF-8 标准宿主。
- **占位素材 vs 布局**：`example.com` 外链图片/背景图未加载明确记为占位外链未验（**不能称图片正常**）；Mermaid/搜索/音乐/视频静态占位单列；非预期横向溢出、文本裁切等才是布局问题。
- **长图截断**：超过浏览器单图 32767px 时保留 L2 的 `screenshot_truncated` 标记与视口原图；若 L2 完全缺图，集成层才用真实引擎分段采集补充并保留原始分段。
- **微信与真机**：微信快照未验（无真实读回）；微信 Android / iOS / 鸿蒙真机全部明确 `未测`。

## 输出结构

```text
<out>/
  index.html / matrix.html   中文总矩阵（主矩阵 = L2-hosted + 编码因果对照 + 裸片段摘要）
  summary.json               集成摘要、核对计数、分类、逐例数据
  L1/                        原始样刊与 L1 静态报告
  hosted-sample/             UTF-8 标准宿主样刊、manifest、host-meta.json、host-verification.json
  L2-raw/                    原始裸片段 L2 结果（205 图、编码乱码与长图截断标记）
  L2-hosted/                 主矩阵 L2 结果（205 图、browser.json、matrix.html、anomaly-index）
  causal/                    编码因果对照样本、L2 输出与 comparison.json
  L3/                        wechat.json（41 例全 untested）
  logs/                      L1 / L2-raw / causal-L2 / L2-hosted / L3 日志
  supplemental/              supplement.json 与分段补充图（仅在 L2 完全缺图时产生）
<out>.zip                    以上目录的 zip 包
```
