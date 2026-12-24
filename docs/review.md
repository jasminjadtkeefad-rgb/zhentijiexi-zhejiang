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

## 首轮文件清单

以下为 `f59f841..8a052f9` 的文件。本次正式部署前复审从 `8a052f9` 继续。

| 范围 | 文件 |
| --- | --- |
| 前端 | `index.html`、`account.js`、`learning.js`、`app.js`、`wordcard.js`、`legacy-wordbook.js`、`zhejiang.css`、`scripts/build-site.mjs` |
| 服务 | `server/auth.js`、`server/passwords.js`、`server/settings.js`、`server/wordbook.js`、`server/index.js`、`server/db.js`、`server/check-db.js`、`server/schema.js`、`server/migrate.js`、`server/migrations.js` |
| 数据 | `db/001_users.sql`、`db/005_user_settings.sql`、`db/006_d1_accounts.sql`、`db/007_auth_throttle.sql`、`scripts/migration/d1-snapshot.py`、`scripts/migration/d1-import.mjs` |
| 配置与 CI | `.env.example`、`.env.migration.example`、`.gitignore`、`package.json`、`package-lock.json`、`eslint.config.js`、`.github/workflows/checks.yml`、`scripts/check.mjs`、`scripts/cloud-dev.sh` |
| 回归测试 | `tests/api.test.js`、`tests/migration.test.js`、`tests/fixtures/cloudflare-d1.sql`、`tests/browser.mjs`、`tests/ecs-rehearsal.sh` |
| 部署 | `deploy/bootstrap.sh`、`deploy/release.sh`、`deploy/nginx.conf`、`deploy/zhejiang-exam.service` |
| 文档 | `README.md`、`docs/api.md`、`docs/mysql-migration.md`、`docs/d1-migration.md`、`docs/deploy-alibaba.md`、`docs/windows.md`、`docs/test-report.md`、`docs/security.md`、`docs/review.md` |

## 正式部署前复审

- 登录状态查询失败时，页面清除旧账号的私人视图，保留未确认状态。确认访客身份后才能向访客单词本或偏好写入。文件导入使用稳定的服务端回执，浏览器存储已满时也能重试。
- 浏览器验收在创建测试账号前检查环回 URL 以及服务返回的专用测试库标记。Windows 自动验收用新数据目录、随机端口和测试账号实际启动 MySQL 8.4，运行完毕清理该实例。日常启动只读校验数据库结构。
- ECS 从个人仓库拉取通过检查的精确提交，发布前用 DML 账号核对数据库结构。已演练失败检查、跳过 Windows 检查、阻止结构不兼容版本、正常更新以及回滚后读回更新前后的私人数据。
- 旧 Cloudflare 已由持有人确认为零真实用户，本次发布跳过服务端数据迁移。D1 工具和本机收藏导入均继续保留。

本轮新增的主要入口为 `site.cmd`、`scripts/windows.ps1`、`scripts/windows.mjs`、`scripts/windows-test.mjs`、`deploy/auto-update.sh`、候选版本检查与定时更新的 systemd 单元，以及 [控制台上线清单](aliyun-console.md)。完整逐文件变更可用 `git diff --name-status 8a052f9..HEAD` 查看。

## 审核后同步到个人仓库

个人仓库以独立的 **aliyun-deploy** 保存阿里云版本。默认分支 `cloudflare-deploy` 继续用于原 Cloudflare 站点。核对目标 PR 的完整提交和所有检查后，将相同 Git 对象快进推送到指定引用。下面的命令从目标仓库检出目录执行。

```powershell
git fetch origin feature/cloud-wordbook
$approved = Read-Host '输入已通过最终检查的完整提交 SHA'
git show --no-patch --oneline $approved
$personal = 'https://github.com/FitzLeewenlei/zhentijiexi-zhejiang.git'
git ls-remote $personal refs/heads/cloudflare-deploy refs/heads/aliyun-deploy
git push $personal "${approved}:refs/heads/aliyun-deploy"
git ls-remote $personal refs/heads/cloudflare-deploy refs/heads/aliyun-deploy
```

对照两次查询，阿里云分支应等于审核 SHA，Cloudflare 分支应仍是原 SHA。已有分支分叉或受保护时，在个人仓库提交以 `aliyun-deploy` 为基线的审查请求并核对新增差异。后续 ECS 自动更新还会独立验证个人仓库此次 push 的 CI。

## 持有人负责的上线事项

确认预算与地域，完成域名、备案及账号授权，配置 RDS 备份与恢复，最后进行真实域名和大陆网络验收。使用现有本地 MySQL 数据时，由管理员另行执行经备份、在副本验证过的迁移计划。[控制台顺序](aliyun-console.md) · [Windows 与本地数据库](windows.md)
