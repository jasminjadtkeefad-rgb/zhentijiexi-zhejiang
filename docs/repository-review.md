# 仓库检查

基线为目标仓库 main 的 `081d73d`。网站通过 `index.html` 启动。`app.js` 读取 `data/catalog.json` 与题型 JSON，处理选题、答案、翻译与逐句解析。`wordcard.js` 读取分片词典并管理词卡。真实旧单词本键是 `zhejiang-wordbook`，记录包含 word、label、lemma、pos、gloss、zhContext。其他本地存储记录侧栏和词性显示偏好。

- 运行时资源为 `data/`、`dict/` 和根目录网页文件。编辑源在 `content/`，Python 脚本用于再生成题库。
- 目标仓库无 Node 后端、数据库、认证、构建或 CI。另一仓库的 Cloudflare Worker 使用 D1、PBKDF2 和不透明会话，与本次指定仓库及 Express、bcrypt、JWT 的目标不同。此分支保留目标仓库基线和旧浏览器数据格式。
- 2026 年 56—60 题已在原 README 记录为原汇编缺失。
- 朗读和外部词典依赖有道。Cloudflare 统计属于外部脚本，题库渲染使用本地资源。
