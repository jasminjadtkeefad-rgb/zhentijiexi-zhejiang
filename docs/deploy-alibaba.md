# 阿里云 ECS 与 RDS MySQL 部署

Nginx 直接提供静态题库，将同一域名的 `/api/` 转发到 ECS 环回地址上的 Express。用户、会话、词条、设置、导入回执与 D1 身份映射保存在 RDS。浏览器使用第一方 HTTPS Cookie。

先按 [阿里云控制台操作顺序](aliyun-console.md) 准备地域、网络、数据库、备份、备案与证书。

## 容量及费用

以下是约 1,000 个注册账号、日常读题为主、单地域部署的起步选型。注册总数不能直接推算高峰并发，bcrypt 登录主要消耗 ECS CPU。

| 资源 | 起步配置与依据 |
| --- | --- |
| ECS | 通用或经济型 2 vCPU、2–4 GiB RAM，40 GiB 系统盘。2 GiB 适合轻量运行，4 GiB 给依赖安装、发布与高峰登录留出空间。 |
| RDS | 同 VPC 的 MySQL 8.4，优先比较当地可售的入门 1–2 核、2–4 GiB、20–40 GiB SSD。预算优先可选基础版，需实例故障自动切换时选高可用版。 |
| 网络 | 同地域私网访问 RDS，公网带宽可从 3–5 Mbps 或按使用流量计费起步。题库按章节加载。监测高峰带宽、API 延迟、429、CPU、内存、连接数与存储增长后调整。 |
| 备份 | 开启 RDS 自动备份及可用的日志备份，按可接受的数据损失窗口和保留期选择配置。旧方案保留最多 52 周周备份，如需同等历史跨度，将加密周期备份保存在限权存储中并做恢复演练。 |

规格和费用取决于地域、可售版本、可用性、流量及备份保留期。下单、计费方式、预算和域名由账号持有人确认。当前公网可用性需要从实际大陆网络验收。

## 私网、系统与凭据

1. ECS 与 RDS 放入同一 VPC，RDS 白名单仅允许所需 ECS 私网来源。安全组开放 80/443，维护入口限制来源。在 RDS 建立 `zhejiang_exam`。运行账号 `exam_app` 只有本库 SELECT、INSERT、UPDATE、DELETE。另行发放仅用于建表和增量迁移的管理账号。
2. 以下脚本面向使用 systemd 的 Ubuntu ECS。由管理员准备 Nginx、Git、curl、jq、tar、flock、sudo 及系统可访问的 Node 22.13+ LTS（建议当前受支持的 Node 24 LTS）。建立非 root 发布账号。安装脚本通过 visudo 校验 sudoers，仅为该账号增加重启应用服务和启动只读结构检查两项授权。Node 的安装路径需同时对服务账号可读可执行。
3. 在 ECS 的私有目录保存应用环境和迁移环境。应用模板为 [.env.example](../.env.example)，管理模板为 [.env.migration.example](../.env.migration.example)。以 root 管理 `/etc/zhejiang-exam/server.env` 和 `/etc/zhejiang-exam/migration.env`，权限 0600。systemd 读取前者后以 `zhejiang-exam` 运行。RDS 官方 CA 文件应允许服务读取。
4. 生产应用设置 `NODE_ENV=production`、`HOST=127.0.0.1`、`PORT=3000`、`TRUST_PROXY_HOPS=1`、`APP_ORIGINS=`、`DB_HOST=实际RDS私网主机名`、`DB_PORT=3306`、`DB_NAME=zhejiang_exam`、`DB_USER=exam_app`、`DB_TLS=1`、`DB_CA_FILE=/etc/zhejiang-exam/rds-ca.pem`，填写实际 `DB_PASSWORD` 和至少 32 字节随机 `JWT_SECRET`。密钥跨发布保持稳定。迁移配置使用相同数据库地址与 TLS 配置，并单独填写 `MIGRATION_DB_USER` 和 `MIGRATION_DB_PASSWORD`。应用进程不读取管理文件。
5. 暂无正式域名时可用本机开发服务，或在已有 ECS 通过 SSH 本地端口转发测试。正式站点需配置域名解析、适用的备案和匹配主机名的 TLS 证书。脚本约定证书位于 `/etc/letsencrypt/live/实际域名/{fullchain.pem,privkey.pem}`，也可由管理员审阅后调整路径。

## 首次安装、验证及上线

以非 root 发布账号取得个人仓库的独立分支，核对完整提交及其 GitHub Actions 结果。发布目录与代码检出分开。

```sh
git clone --branch aliyun-deploy --single-branch https://github.com/FitzLeewenlei/zhentijiexi-zhejiang.git ~/zhejiang-ops
cd ~/zhejiang-ops
git rev-parse HEAD
```

由系统管理员确认本机 Node、npm 和证书路径，执行一次系统配置。

```sh
sudo ./deploy/bootstrap.sh deployer 实际域名
```

脚本创建低权限服务账号、发布目录，安装 Nginx 和 systemd 配置并运行 `nginx -t`。它会要求人工审阅已存在且内容不同的系统配置。然后以发布账号构建指定版本。

```sh
read -r revision
./deploy/release.sh stage "$revision"
```

输入审核通过的 40 位提交 SHA。构建通过 `git archive` 提取该提交，执行锁文件安装、静态构建及生产依赖裁剪。管理员从已审阅的发布版本执行数据库工作，先在可恢复副本演练。这里的绝对路径示例假定环境文件由管理员读取。

```sh
cd "/srv/zhejiang-exam/releases/$revision"
node --env-file=/etc/zhejiang-exam/server.env server/migrate.js --dry-run
node --env-file=/etc/zhejiang-exam/migration.env server/migrate.js --apply
node --env-file=/etc/zhejiang-exam/server.env server/migrate.js --verify
```

如需带入现有本地 MySQL 数据，先在隔离空库演练恢复，再安排最终停写、备份和逐项验收。持有人已确认本次 D1 服务端迁移可跳过。[MySQL 迁移](mysql-migration.md)

回到运维检出，以发布账号启用版本。

```sh
./deploy/release.sh publish "$revision"
curl -fsS https://实际域名/api/health
curl -fsS https://实际域名/release-id.txt
```

发布脚本用文件锁串行操作，将 `current` 原子切换至新发布目录，重启 systemd，验证数据库连接和正在提供的静态版本 SHA。已有可用版本时，健康检查失败会切回上一版本并再次检查。首次启动失败可用 `journalctl -u zhejiang-exam` 查看启动错误。Nginx 只对外提供 `current/dist` 和同源 API。

## 通过 GitHub 自动更新

个人仓库的 `aliyun-deploy` 是更新来源。每次推送该分支会运行同一套 Windows 和 Linux 检查。首次发布并验收完成后，由管理员启用 ECS 的 systemd 定时器。安装脚本只放置单元文件，定时器的启用由这一步控制。

```sh
sudo systemctl enable --now zhejiang-exam-update.timer
systemctl list-timers zhejiang-exam-update.timer
journalctl -u zhejiang-exam-update -n 30
```

ECS 大约每五分钟主动读取公开仓库。所需出站目的地包括 GitHub、GitHub API 和 npm 注册表。GitHub 无需连接服务器的 SSH 端口；公开仓库模式使用匿名 HTTPS。自动更新单元运行在发布账号下，应用的 JWT、RDS 密码和迁移凭据均保存在 ECS 私有配置。

1. 开发分支提交后接受审查，将审核通过的代码同步到个人仓库 `aliyun-deploy`。在 GitHub 分支规则中限制强推并设置必要的审查和检查。线上旧 Cloudflare 继续使用专属分支。
2. ECS 只接受个人仓库该分支的快进更新。它按完整 SHA 查找 `.github/workflows/checks.yml` 的 push 运行，再核对同一次尝试中的 `verify` 和 `windows` 都成功。缺少结果、GitHub 不可达、配额受限或构建失败时，当前版本继续服务，详情写入本机 journal。
3. 从该 SHA 构建独立目录。构建期间如果分支前进，本次暂缓切换。发布前以应用账号运行候选版 `server/migrate.js --verify`，检查现有表结构与用户归属。出现待执行 DDL 时，先由管理员审核计划、备份、在副本验证，再处理正式结构。普通发布不执行 DDL 或任何数据导入。
4. 原子切换 `current` 后，检查应用、数据库和静态版本号。健康检查失败时自动恢复已有的可用版本，并暂停后续自动切换。用户账号、会话、单词本、学习设置和导入回执始终保存在发布目录之外的 RDS。跨版本保留同一份服务环境配置和 JWT 密钥。

### 暂停、回滚及恢复更新

每次人工发布前记录当前完整 SHA。回滚可用同一工具切换到已构建且与当前数据库兼容的版本。回滚同时暂停自动更新，避免定时器随即重新发布刚撤回的版本。

```sh
cat /srv/zhejiang-exam/current/dist/release-id.txt
/usr/local/libexec/zhejiang-exam/release.sh pause
# 填写已记录且已在本机发布过的完整 SHA
/usr/local/libexec/zhejiang-exam/release.sh rollback "$previous"
curl -fsS https://实际域名/api/health
# 故障修复且 GitHub 检查通过后
/usr/local/libexec/zhejiang-exam/release.sh resume
```

应用回滚保留发布前后新增的记录。数据库恢复属于独立的事故处理流程，需保全新写入、验证恢复点并人工确定切换窗口。RDS 备份恢复先落到独立目标。更新器、sudoers、Nginx、证书或 systemd 模板本身有变更时，管理员审阅差异后单独安装，并执行 `nginx -t`、`systemctl daemon-reload` 与服务检查。安装脚本遇到内容不同的已有系统文件时会给出文件名供核对。

上线后，从实际大陆网络检查站点、词卡和有道发音，验证两个设备同步、备份恢复、告警与证书续期。[控制台上线清单](aliyun-console.md)
