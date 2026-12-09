# PR #1 功能对照与交付清单

对照源为个人仓库的 `cloudflare-deploy@adc3716`。本轮工作起点为目标仓库 PR #1 的 `feature/cloud-wordbook@f59f841`。目标运行架构为 Express、MySQL 8.4 与同域 HTTPS。按 Git 对象对照，共有 211 个相同文件，9 个同名文件存在差异。仅旧分支持有的文件是 Worker、D1 初始 SQL、Wrangler 配置及 Cloudflare 部署说明。

| 项目 | 旧站行为 | 本轮验收 |
| --- | --- | --- |
| 账号 | 注册、确认密码、登录、退出，旧用户名可含中文 | 恢复注册确认，保留新站注册规则，支持原用户名、旧密码和单设备会话撤销。 |
| 单词本 | 浏览器缓存与 D1 JSON 合并 | 私人词条逐项写入 MySQL，支持增删改查、网络失败重试、跨设备和登录后加载。 |
| 学习偏好 | `sidebar` 和 `pos` 随整个用户数据文档同步 | 本轮新增按用户、按字段的设置接口。登录、返回页面、网络恢复或手动同步时恢复控件。手机临时抽屉继续保持设备本地交互。 |
| 本地学习数据 | `zhejiang-wordbook`、`zhejiang-sidebar`、`zhejiang-pos`；旧账号归属标记与每用户备份 | 兼容访客旧键及 `zhejiang-local-backup:<UUID>`。带旧账号标记时按映射读取，访客使用独立空间。支持同来源导入、跨来源文件迁移及原数组备份。 |
| 题库与词典 | 2013—2026 年真题、逐句语法和翻译、阅读、七选五、选词、完形、简答、双向翻译、写作、词卡和有道外链 | 两分支的 `content/`、`data/`、`dict/` Git 树和作文图片完全相同。CI 逐页打开 154 条路由，并实际点击答案、词卡和移动端侧栏。 |
| 版本与存储 | D1 整体 JSON、revision 和 Worker 会话 | MySQL 独立记录，设置按字段并发写入，导入保留旧 revision。旧会话切换为重新登录。 |
| 运维 | Worker 部署、D1 Time Travel、R2 周备份 | ECS 原子发布、RDS 自动备份和独立恢复演练。原备份由旧站负责人按原保留期管理。 |

## 本轮文件清单

以下相对于本轮起点 `f59f841`，完整差异可用 `git diff --name-status f59f841..HEAD` 查看。

| 范围 | 文件 |
| --- | --- |
| 前端 | `index.html`、`account.js`、`learning.js`、`app.js`、`wordcard.js`、`legacy-wordbook.js`、`zhejiang.css`、`scripts/build-site.mjs` |
| 服务 | `server/auth.js`、`server/passwords.js`、`server/settings.js`、`server/wordbook.js`、`server/index.js`、`server/db.js`、`server/check-db.js`、`server/schema.js`、`server/migrate.js`、`server/migrations.js` |
| 数据 | `db/001_users.sql`、`db/005_user_settings.sql`、`db/006_d1_accounts.sql`、`db/007_auth_throttle.sql`、`scripts/migration/d1-snapshot.py`、`scripts/migration/d1-import.mjs` |
| 配置与 CI | `.env.example`、`.env.migration.example`、`.gitignore`、`package.json`、`package-lock.json`、`eslint.config.js`、`.github/workflows/checks.yml`、`scripts/check.mjs`、`scripts/cloud-dev.sh` |
| 回归测试 | `tests/api.test.js`、`tests/migration.test.js`、`tests/fixtures/cloudflare-d1.sql`、`tests/browser.mjs`、`tests/ecs-rehearsal.sh` |
| 部署 | `deploy/bootstrap.sh`、`deploy/release.sh`、`deploy/nginx.conf`、`deploy/zhejiang-exam.service` |
| 文档 | `README.md`、`docs/api.md`、`docs/mysql-migration.md`、`docs/d1-migration.md`、`docs/deploy-alibaba.md`、`docs/windows.md`、`docs/test-report.md`、`docs/security.md`、`docs/review.md` |

## 审核后同步到个人仓库

个人仓库的默认分支也是线上部署分支 `cloudflare-deploy`。建议在个人仓库创建独立的 `review/express-mysql` 分支用于留存审核通过的版本。先核对 Cloudflare 构建设置中的生产及预览分支选择。以下是审核后由持有人执行的 PowerShell 示例。

```powershell
git fetch origin
$approved = Read-Host '输入审核通过的完整提交 SHA'
git show --no-patch --oneline $approved
git remote get-url personal
# 第一次设置这个远端时执行
# git remote add personal https://github.com/FitzLeewenlei/zhentijiexi-zhejiang.git
git push personal "${approved}:refs/heads/review/express-mysql"
git ls-remote personal refs/heads/review/express-mysql
```

核对返回 SHA 与审核记录。如需个人仓库内再审，显式选择独立的 Express 集成分支为 PR 基线。若留存分支已有分叉，另建带版本号的分支保留两个版本。当前改动只推送到目标仓库的 PR #1。

## 仍需持有人安排

- 审核 PR 和其最新提交的检查，决定何时合并或同步审核版本。
- 在已有 Cloudflare 账户运行只读计数。如果有真实用户，安排备份、停写窗口和迁移负责人，在隔离 MySQL 副本逐项验收。用户名冲突需核对源账号归属。
- 在本人 Windows 电脑用应用账号运行只读检查，备份原库并验证可恢复性，由独立管理员处理报告中的增量 DDL。
- 确定地域、预算、域名、备案、证书、RDS 备份保留期及访问权限，授权后再进行实际 ECS/RDS 发布、恢复演练与大陆网络验收。
