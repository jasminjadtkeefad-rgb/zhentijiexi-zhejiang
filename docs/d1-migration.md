# 从 Cloudflare D1 迁移到 MySQL

本次正式发布已由持有人确认旧 Cloudflare 没有真实用户，直接跳过下面的服务端查询、导出和导入。工具用于历史兼容，自动化回归仅使用合成记录。原浏览器中保留的词条仍可导入。[旧域名浏览器收藏操作](#旧域名上仅存于浏览器的数据)

迁移依据为旧分支 `adc3716` 的 `migrations/0001_initial.sql` 和 Worker。工具读取离线副本。实际切换前由账号持有人确定维护窗口、生成一致快照，并保留可恢复的原始备份。

## 先确认是否需要迁移

使用已有 Cloudflare 登录，在旧仓库的只读工作副本执行以下 D1 查询。绑定名为 `DB`，先确认 Wrangler 指向正确账号和数据库。

```sh
npx wrangler d1 execute DB --remote --command "SELECT (SELECT count(*) FROM users) AS accounts, (SELECT count(*) FROM user_data) AS learning_profiles"
```

两个计数均为零时可跳过服务器数据迁移。只有 `user_data` 有记录时应先核对孤立记录。浏览器本地收藏仍可单独导入。真实计数由这次只读查询确定。

## 获取和检查离线快照

用管理员已有的 D1 SQL 备份、R2 历史备份或经授权的 Wrangler 导出。导出可能短时影响 D1 服务，应由旧站负责人安排。将文件保存在仓库外的受限目录。SQL、SQLite 和转换后的 JSON 都属于敏感备份。Linux 使用权限 0700 的目录和 `umask 077`，Windows 使用私人目录和 ACL。

```sh
npx wrangler d1 export DB --remote --output=/private/backup/source.sql
python3 scripts/migration/d1-snapshot.py /private/backup/source.sql
python3 scripts/migration/d1-snapshot.py /private/backup/source.sql --output /private/backup/d1-snapshot.json
```

导出命令从旧 Worker 配置目录执行，转换命令从新项目目录执行。Windows 可使用 `py -3`。转换器只依赖 Python 标准库，支持 Wrangler SQL 与离线一致的 SQLite 数据库。SQL 在内存数据库解析，限定可执行的 SQLite 操作，拒绝附加数据库、触发器与扩展。只读检查输出两项计数。输出文件使用排他创建。迁移文件只包含账户身份、密码验证材料及学习记录。

## 在 MySQL 副本演练

先按 [MySQL 结构迁移](mysql-migration.md) 创建所需表并执行 `npm run db:verify`。确认应用与迁移配置指向同一演练库。在用户登录或写入之前依次运行下列命令。

```sh
npm run d1:plan -- --input /private/backup/d1-snapshot.json
npm run d1:apply -- --input /private/backup/d1-snapshot.json
npm run d1:verify -- --input /private/backup/d1-snapshot.json
```

`plan` 与 `verify` 使用应用账号和只读一致性事务。`apply` 使用独立迁移账号，在一个 InnoDB 事务内写入整批并逐户回读校验。失败时回滚整批。输出为计数、问题原因及源 ID，应限制操作日志访问。退出码非零表示需要调查。若快照达数百 MB，预先确认迁移主机可在内存中容纳导出及解析后的数据。

| D1 源 | MySQL 处理 |
| --- | --- |
| users.id、username、username_norm | MySQL 分配数值 ID，`d1_accounts` 保留源 UUID、原名与规范化登录名。旧版允许中文。遇到 ASCII 目标列时使用受保留的内部标识，用户仍用原名登录。 |
| password_hash | 识别 PBKDF2-SHA-256 原格式和两版迭代参数。首次正确登录后，事务内升级为成本 12 的 bcrypt。超过 72 个 UTF-8 字节的旧密码，先对带版本域标识的完整输入做 SHA-384，再将其固定长度 ASCII 编码交给 bcrypt，保存可识别的算法版本。 |
| created_at、updated_at、last_login_at、email、email_verified_at | 按 UTC 秒时间戳转换，映射表保留旧资料，新用户行保留原注册时间。已有邮箱不作为新站认证凭证。 |
| user_data.wordbook | 使用目标库字段限制，保留词卡字段与顺序。原站没有逐词收藏时间，使用该学习记录的更新时间。无法无损映射的额外字段、重复词或超长值会报告并阻止导入。 |
| settings、revision、updated_at | 恢复 sidebar、pos、旧版本及更新时间。无学习记录的账号可以首次登录后开始收藏。 |
| sessions、限流、邮件验证和密码重置令牌 | 用户在新站重新登录，建立新 JWT 会话和安全状态。旧会话及旧令牌随原始备份留在旧系统。 |

同名用户、MySQL 排序规则碰撞、孤立数据或已映射账号的源快照变化会报告。操作人核对源 ID 后与账号所有者确认冲突处理方案，再生成新的演练副本。导入器不把两个同名用户自动合并。相同源数据重放时会按映射与摘要跳过已导入账号，保留上线后产生的改动。`verify` 用于切换前的逐项一致性验收，登录升级或修改设置后再运行会如实报告差异。

## 切换与回退

用一份隔离副本验证旧账号登录、时间、词条和两项偏好，再在已授权的停写窗口重新取得最终快照。对已备份的生产 MySQL 重做只读计划、导入和校验，记录各计数，最后切换流量。保留旧 D1 及 RDS 恢复点。开放新站写入后，如需回退，请先保全新增用户和收藏并核对差量。用户在旧站浏览器中独有的数据需通过本人登录后的本机导入或备份文件转移。

## 旧域名上仅存于浏览器的数据

同一来源升级时，用原账号登录，浏览器会按旧 UUID 识别相应收藏和设置。换域名时，浏览器只能读取与当前页面来源相同的存储。已有 D1 同步记录会随上述迁移到新账号。以下步骤适用于只存在于一台设备的额外记录。

1. 如果旧来源已提供 `/legacy-wordbook.html`，在原浏览器登录原账号，打开该页下载私人 JSON。在新站用同一账号登录，打开「我的单词本」导入文件。
2. 旧站尚未提供导出页时，可保持其原部署，在原浏览器的开发者工具中打开 Application → Local Storage，选择旧站来源。无 `zhejiang-cloud-account` 标记的个人访客设备可将 `zhejiang-wordbook` 的完整数组值保存为 UTF-8 JSON 备份。
3. 有旧账号标记的设备，先在原站登录，并在同一来源打开 `/api/auth/me` 核对本人旧 UUID。标记与本人相同才读取当前 `zhejiang-wordbook`、`zhejiang-sidebar`、`zhejiang-pos`。标记不同则仅使用 `zhejiang-local-backup:<本人旧UUID>`。将本人数据保存为包含 `schema: 1`、`ownerId`、`wordbook`、`settings` 的 JSON，`ownerId` 填本人旧 UUID。新版会检查登录账号与此 UUID 的映射。
4. 在新站导入后，用另一设备核对收藏和设置。保留原浏览器数据和私有备份供核对。备份文件仅在本人设备之间传递。
