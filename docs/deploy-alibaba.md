# 阿里云 ECS 与 RDS MySQL 部署

Nginx 直接提供静态题库，将同一域名的 `/api/` 转发到 ECS 环回地址上的 Express。用户、会话、词条、设置、导入回执与 D1 身份映射保存在 RDS。浏览器使用第一方 HTTPS Cookie。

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
2. 以下脚本面向使用 systemd 的 Ubuntu ECS。由管理员准备 Nginx、Git、curl、tar、flock 及系统可访问的 Node 22.13+ LTS（建议当前受支持的 Node 24 LTS）。建立非 root 发布账号，并为其授权有限的 `sudo systemctl restart zhejiang-exam`。Node 的安装路径需同时对服务账号可读可执行。
3. 在 ECS 的私有目录保存应用环境和迁移环境。应用模板为 [.env.example](../.env.example)，管理模板为 [.env.migration.example](../.env.migration.example)。以 root 管理 `/etc/zhejiang-exam/server.env` 和 `/etc/zhejiang-exam/migration.env`，权限 0600。systemd 读取前者后以 `zhejiang-exam` 运行。RDS 官方 CA 文件应允许服务读取。
4. 生产应用设置 `NODE_ENV=production`、`HOST=127.0.0.1`、`PORT=3000`、`TRUST_PROXY_HOPS=1`、`APP_ORIGINS=`、`DB_HOST=实际RDS私网主机名`、`DB_PORT=3306`、`DB_NAME=zhejiang_exam`、`DB_USER=exam_app`、`DB_TLS=1`、`DB_CA_FILE=/etc/zhejiang-exam/rds-ca.pem`，填写实际 `DB_PASSWORD` 和至少 32 字节随机 `JWT_SECRET`。密钥跨发布保持稳定。迁移配置使用相同数据库地址与 TLS 配置，并单独填写 `MIGRATION_DB_USER` 和 `MIGRATION_DB_PASSWORD`。应用进程不读取管理文件。
5. 暂无正式域名时可用本机开发服务，或在已有 ECS 通过 SSH 本地端口转发测试。正式站点需配置域名解析、适用的备案和匹配主机名的 TLS 证书。脚本约定证书位于 `/etc/letsencrypt/live/实际域名/{fullchain.pem,privkey.pem}`，也可由管理员审阅后调整路径。

## 首次安装、验证及上线

在独立的运维检出中获取已审核的完整提交 SHA。发布目录与代码检出分开。先执行一次系统配置。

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

数据来自原 MySQL 或 D1 时，在停写窗口内按对应文档备份、恢复或导入，并完成逐项验收。[MySQL 迁移](mysql-migration.md) · [D1 迁移](d1-migration.md)

回到运维检出，以发布账号启用版本。

```sh
./deploy/release.sh publish "$revision"
curl -fsS https://实际域名/api/health
curl -fsS https://实际域名/release-id.txt
```

发布脚本用文件锁串行操作，将 `current` 原子切换至新发布目录，重启 systemd，验证数据库连接和正在提供的静态版本 SHA。已有可用版本时，健康检查失败会切回上一版本并再次检查。首次启动失败可用 `journalctl -u zhejiang-exam` 查看启动错误。Nginx 只对外提供 `current/dist` 和同源 API。

## 更新与回滚

每次更新都记录当前提交，再拉取、审核并构建新提交。常规代码发布只切换程序和静态文件。RDS 数据、环境文件和签名密钥独立于发布目录。只有数据库计划显示有结构变更时，管理员才在确认备份和向后兼容性后执行。D1 导入是单独的割接动作。

```sh
previous=$(cat /srv/zhejiang-exam/current/dist/release-id.txt)
git fetch origin
./deploy/release.sh stage "$revision"
# 管理员核验 schema 计划，再发布
./deploy/release.sh publish "$revision"
# 需要回退时，使用已验证与当前数据库兼容的旧版本
./deploy/release.sh rollback "$previous"
```

回滚脚本仅切换程序，保留当前数据库写入。已有 D1 用户后，回退版本还需能验证旧密码和升级后的长密码。涉及不兼容的数据库演进时，先制定独立的前向修复和恢复方案，再开放写入。回退前保留新账号、词条和学习设置的差量。恢复演练在新的 RDS 实例或空白库完成。

上线验收包括大陆网络的 HTTPS、154 个题库入口中的代表页、词典、外部有道发音、注册登录、两个设备收藏与设置同步、账户隔离、备份恢复和告警。第三方统计与有道服务的境内可达性需在实际网络核验。
