---
"@stylewx/api": patch
"@stylewx/mcp-server": patch
"@stylewx/service": patch
"@stylewx/publisher": patch
---

编辑器、MCP 和 REST 发布前统一检查正文，跳过预览截图。组件报错、校验失败或图片无法搬运时停止建稿。关闭自动搬运时，需上传的图片也会阻止建稿。编辑器忽略过期预览结果。
