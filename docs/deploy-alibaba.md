# 阿里云部署

前端静态文件由 ECS 上的 Nginx 提供。Nginx 把同域 `/api/` 请求转给仅监听环回地址的 Express。应用通过 VPC 私网连接 RDS MySQL 8.4。这种部署让题库与接口都走同一个 HTTPS 域名，浏览器无需配置另一套 API 地址。RDS 的 MySQL 版本以所选地域实际提供的规格为准。若该地域没有 8.4，可在购买前选择提供该版本的地域。

## 本地开发

保留本地现有 `zhejiang_exam` 数据库和 `exam_app` 用户。使用 Node.js 22 或更新版本。先备份已有库，并检查下列元数据。

```sql
SHOW CREATE TABLE zhejiang_exam.users;
SHOW CREATE TABLE zhejiang_exam.wordbook_items;
SHOW GRANTS FOR CURRENT_USER;
```

迁移会保留既有记录、表名与列。它识别整数自增主键、`users.username`、`users.password_hash`、`created_at`、`wordbook_items.user_id` 与 `word`，沿用已有 `part_of_speech` / `pos` 和 `meaning` / `gloss` / `definition`。它会添加缺少的词卡字段和会话、导入回执表。既有用户名索引区分大小写时，需要补充规范化唯一索引。遇到不兼容的基础字段或已有大小写重名时会报错。MySQL DDL 逐条提交，请先在备份副本运行并检查。运行时需 SELECT、INSERT、UPDATE、DELETE。迁移所需 CREATE、ALTER、INDEX、REFERENCES 权限可由单独的数据库迁移账号持有。

```sh
npm ci
cp -n .env.example .env
# 编辑 .env，填写现有 MySQL 的配置和随机 JWT_SECRET。
# openssl rand -hex 48
npm run db:migrate
npm run build
npm start
```

同一台机器上可以填写 `DB_SOCKET_PATH`。若本地开发通过 TCP 连接 MySQL 8.4，启用受信任的 TLS，或将 MySQL 数据目录的可信 `public_key.pem` 复制到应用可读位置，并设置 `DB_SERVER_PUBLIC_KEY_FILE`。相关值均保存在私有环境文件中。`npm test` 只接受名称以 `_test` 结尾的验证库。Codex Cloud 的独立测试库用 `scripts/cloud-dev.sh prepare` 启动数据库和初始化结构，`scripts/cloud-dev.sh start` 启动网站，`scripts/cloud-dev.sh test` 执行 API 集成测试。浏览器回归使用 `npm run test:browser`，可用 `CHROMIUM_PATH` 指定已有 Chromium。

## ECS 和 RDS

1. 确认地域、ECS 与 RDS 规格和预算。将实例放在同一 VPC。限制 RDS 私网白名单为 ECS 的实际私网来源，避免把 3306 暴露到公网。在 RDS 中创建 `zhejiang_exam` 并启用自动备份。在空库中运行迁移即可建表。若需搬迁现有 MySQL 数据，先在测试实例做备份恢复演练，再安排写入冻结、备份、导入、核对行数和切换。
2. 让 ECS 安装 Node.js 22 或以上版本与 Nginx。检出审核过的提交到 `/srv/zhejiang-exam`，用构建用户执行 `npm ci` 和 `npm run build`。静态文件发布范围为 `dist/`。让 Nginx 能遍历上层目录并读取静态文件，例如 `chmod -R a+rX dist`。应用账号 `zhejiang-exam` 只需读程序文件。创建同名系统用户和组后，把 [systemd 单元](../deploy/zhejiang-exam.service) 安装到 `/etc/systemd/system/`。如 Node.js 的绝对路径不同，更新 `ExecStart`。
3. 创建 root 专用的 `/etc/zhejiang-exam/server.env`，权限设为 0600。参照 `.env.example` 填入下列配置，将占位项替换为实际值。数据库密码和 JWT 密钥通过安全配置渠道录入。JWT 密钥更新会使现有 JWT 失效。将 RDS 官方 CA 放到只有服务能读取的路径，CA 文件应允许 systemd 服务账号读取。
```dotenv
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
TRUST_PROXY_HOPS=1
APP_ORIGINS=
DB_HOST=实际的RDS私网主机名
DB_PORT=3306
DB_NAME=zhejiang_exam
DB_USER=exam_app
DB_PASSWORD=从安全配置渠道录入
DB_TLS=1
DB_CA_FILE=/etc/zhejiang-exam/rds-ca.pem
JWT_SECRET=单独生成的随机密钥
```
4. 从应用目录按 [迁移方案](mysql-migration.md) 核对已有库，用具备迁移权限的配置运行 `node --env-file=/path/to/migration.env server/migrate.js`。生产服务继续使用受限的 `exam_app`。执行 `systemctl daemon-reload` 和 `systemctl enable --now zhejiang-exam`，先从 ECS 本机测试 `curl -fsS http://127.0.0.1:3000/api/health`。
5. 有域名和 TLS 证书后，将 [Nginx 配置](../deploy/nginx.conf) 安装到生效的站点目录。替换示例主机名、证书路径，核对 Nginx 能读 `dist/`。执行 `nginx -t` 后重载。安全组仅开放所需的 80/443 及受限运维入口。当前反代拓扑为单层 Nginx，`TRUST_PROXY_HOPS=1`，由 Nginx 用实际客户端地址重写转发头。若以后引入 CDN 或负载均衡，先核对可信代理链。API 默认同源。若增设同站的前端来源，可明确填入 `APP_ORIGINS`，并在前端站点反代 `/api/`，以便账号 Cookie 保持第一方上下文。
6. 发布后从中国大陆实际网络检查 HTTPS 首页、题库、`/api/health`、注册、退出、跨设备收藏。检查有道朗读和外链词典。它们沿用原网站的外部服务。Cloudflare 统计脚本属于原站外部请求，题库与认证均可独立加载。检查 RDS 备份策略，并从恢复副本验证定期可恢复性。可以用计划任务定期清理过期会话 `DELETE FROM sessions WHERE expires_at < UTC_TIMESTAMP(3)`。

## 暂无域名的测试

在本机或云机器环回地址用开发配置完成浏览器验证。若已有 ECS，可通过 SSH 隧道将测试服务转发到个人电脑的环回地址，公开上线前保持服务仅在内网或环回监听。生产 HTTPS 配置可用受信任的测试证书验证；正式域名、DNS、证书与中国大陆站点要求的备案后续由账号持有人处理。

## 从旧站迁移浏览器单词

同一站点地址升级后，首次登录且当前浏览器有旧数据时，单词本会提示导入。导入成功后保留本地原始记录。旧网站与新域名不同的时候，浏览器按协议、主机与端口隔离站点存储。请在旧站的同一来源发布 `legacy-wordbook.html` 和 `legacy-wordbook.js`，原站样式可继续使用。用户在原浏览器打开旧站备份页，下载 JSON，再登录新站，从「我的单词本」导入备份文件。应在旧站仍可访问时安排这一步。每个用户要在收藏过单词的对应浏览器重复导出。

## 需账号持有人处理

- 确认 ECS、RDS、证书选项及预算，开通实例、配置 VPC 白名单、私网连接和备份。
- 通过受控方式提供部署访问，创建数据库账号并在服务器配置密钥。
- 准备正式域名、备案、DNS 与证书，并确认公网切换。
- 如果旧站与新站地址不同，把备份页发布到旧站来源，给现有用户留出导出期。
