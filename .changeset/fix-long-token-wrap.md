---
"@stylewx/theme": patch
---

根节点默认补 `word-break: break-word` 断行兜底（主题显式声明的 `wordBreak` 优先），普通正文连续长英文/URL 不再撑宽页面；不使用 overflow 隐藏裁切，代码块与横向画廊继续保留各自横滑。同步更新生产入口兼容基线。
