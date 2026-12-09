# 浙江省专升本英语历年真题解析

本网站收录 2013—2026 年浙江专升本英语试题，含逐句语法分析、词卡、翻译与作文范文。原汇编缺少 2026 年第 56—60 题，页面中保留了原题号与说明。

## 本地启动

使用 Node.js 22+ 和 MySQL 8.4。运行 `npm ci`，从 `.env.example` 创建私有 `.env`，填写数据库连接与随机 JWT 密钥。然后运行 `npm run db:migrate`、`npm run build`、`npm start`。有既有数据库时，先按迁移方案检查、备份并使用独立的迁移权限。[MySQL 迁移](docs/mysql-migration.md) · [阿里云部署](docs/deploy-alibaba.md)

前端仍为静态资源，账号登录和云端单词本通过同源 `/api` 接入 Express。发布到仅支持静态文件的平台时，题库可以读取，账号和云端收藏需要同源 API 反代。[接口说明](docs/api.md)。

## 以后修改题目

- `data/` 是网页直接读取的题库，按年份和题型分文件。
- `dict/` 保存按首字母分组的词典数据。
- `content/` 保存每年的可编辑试题、答案、翻译和解析。
- 从 `content/` 重新生成网页题库时，编辑环境需要 Python 3、spaCy 3.8 和 en_core_web_sm 3.8。运行 `python -X utf8 scripts/compile.py` 后，更新后的题库会写入 `data/`。
