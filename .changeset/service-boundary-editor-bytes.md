---
"@stylewx/service": patch
"@stylewx/api": patch
"@stylewx/mcp-server": patch
---

收紧入口与 service 边界：编辑器端点的渲染、HTML 导入、上传图片处理、文章读取、封面生成与品牌包字节导入导出下沉到 service；生成主题保存与发布本地图片解析由 service 统一提供，编辑器和 REST 不再各写一份规则。
