# 浙江省专升本英语历年真题解析

网站收录 2013—2026 年试题，包含逐句语法分析、词卡、翻译和作文范文。2026 年第 56—60 题沿用原汇编缺失说明。登录后，单词本、侧栏状态和词性标签通过同源 Express API 保存到 MySQL 8.4。

## Windows 快速使用

在 VS Code 的 PowerShell 运行 `.\site.cmd test` 即可验收。启动器使用已有 MySQL 8.4 程序创建一次性测试实例。日常使用 `.\site.cmd`，已有 `.env` 会自动读取；首次缺少密码时按提示输入。网站默认地址为 `http://127.0.0.1:3000/`。[完整 Windows 说明](docs/windows.md)

## 手动本地开发

使用现有 MySQL、Node.js 22.13+ LTS 和锁文件运行 `npm ci`。从 `.env.example` 创建私有 `.env`，填写 `zhejiang_exam`、`exam_app` 的连接信息及随机 JWT 密钥。

1. 运行 `npm run db:check` 和 `npm run db:plan` 只读检查现有结构。
2. 若有待执行 DDL，先备份并在副本演练。由管理员单独配置 `.env.migration`（模板为 `.env.migration.example`），运行 `npm run db:migrate`。普通运行账号只需 SELECT、INSERT、UPDATE、DELETE。
3. 运行 `npm run db:verify`、`npm run build` 和 `npm start`。浏览器打开 `http://127.0.0.1:3000/`。Windows PowerShell 可用 `npm.cmd`。[Windows 操作与排错](docs/windows.md)

## 迁移与部署

持有人已确认旧 Cloudflare 没有真实用户，本次上线跳过 D1 服务端迁移。历史工具继续保留，浏览器旧收藏仍可由用户导入。个人仓库通过独立的 `aliyun-deploy` 分支保存阿里云版本。

- [MySQL 现有库迁移](docs/mysql-migration.md) · [D1 历史账户、密码与学习数据迁移](docs/d1-migration.md)
- [阿里云控制台按顺序操作](docs/aliyun-console.md) · [阿里云规格、上线、更新与回滚](docs/deploy-alibaba.md) · [API 说明](docs/api.md)
- [功能对照及文件清单](docs/review.md) · [安全检查](docs/security.md) · [测试报告](docs/test-report.md)

## 维护题库

`content/` 保存编辑源，`data/` 是浏览器按年份和题型读取的题库，`dict/` 保存分片词典。主动更改题目时可在具备 Python、spaCy 3.8 和 en_core_web_sm 3.8 的编辑环境运行 `python -X utf8 scripts/compile.py`。日常开发和发布直接使用已提交的题库。
