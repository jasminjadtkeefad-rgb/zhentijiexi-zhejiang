# 现有 MySQL 数据库迁移方案

目标为 MySQL 8.4、InnoDB、utf8mb4。现有库 `zhejiang_exam` 与运行账号 `exam_app@127.0.0.1` 继续使用。

| 对象 | 兼容性与变更 |
| --- | --- |
| `users` | 保留 BIGINT UNSIGNED 自增主键、用户名索引、密码哈希和时间戳。用户名排序规则为大小写不敏感时复用现有唯一索引。如果既有索引区分大小写，先用只读检查确认没有大小写重名，再添加规范化的生成列与唯一索引。 |
| `wordbook_items` | 保留主键、`(user_id,word)` 唯一索引、`user_id` 索引与级联删除外键。保留 `word VARCHAR(80)`、`label VARCHAR(120)` 和可空的 `gloss VARCHAR(255)`。按需补充 `lemma`、`pos` 和 `zh_context` 列。 |
| 单词本学习进度 | 在 `wordbook_items` 上增量添加 `source_sentence`、`source_offset`、`starred`、`review_rating`、`review_stage`、`review_count` 和 `next_review_at`。已有词条首次进入新词列表。升级前按下方流程由管理员执行迁移，常规发布使用只读校验。 |
| `sessions`、`wordbook_imports`、`user_settings`、`d1_accounts` | 补建会话、导入回执、学习设置及旧身份映射表，使用与现有 `users.id` 匹配的 BIGINT UNSIGNED 外键。 |
| `practice_sheets` | 由管理员增量新建，脚本为 `db/008_practice_sheets.sql`。主键是账号、年份和单元，外键类型与 `users.id` 一致。作答和笔迹以 JSON 保存，带并发版本号和更新时间。备份与恢复时一并核对行数和抽样记录。回滚应用代码时保留此表。 |
| `auth_throttle` | 持久保存限流计数、时间窗口和 HMAC 键。 |
| `word_marks` | 管理员通过迁移工具按需执行 `db/009_word_marks.sql`，以账号和规范化英文拼写为联合主键。每个词只有一种颜色，外键类型自动匹配 `users.id`。不回填或改写已有收藏、复习进度和笔迹。整库备份和恢复时核对本表，回滚代码时保留它。 |
| 既有账号和词条 | 无数据回填。原用户 ID、词条 ID、时间戳、哈希和收藏保留。已有 bcrypt 的账号继续用原密码登录。 |

`npm run db:check` 使用当前连接运行只读检查，输出列结构、词条表索引与外键、无法识别的密码哈希数量和大小写重名数量。`reviewPrivilegesBeyondApplicationDml` 为 true 时，请管理员检查该连接的授权范围。已有词条表的用户外键和完整 `(user_id, word)` 唯一索引会在 DDL 前核对。若结构与报告不符，工具会在原表上执行 DDL 前停止。

若无法识别的密码哈希数量非零，先查明旧认证格式并决定兼容或账号恢复方案。若有大小写重名，先由账号持有人确定处理方式，再添加唯一索引。若导入旧浏览器数据超过原列长度，接口返回校验错误，整批回滚，原浏览器备份仍可用。

## 本地执行顺序

1. 用 `exam_app` 运行 `npm run db:check`，确认字段、排序规则和统计结果。记录数据库版本并准备可恢复的备份。
2. 由管理员使用独立、私有的迁移连接配置，在备份副本先用应用账号执行 `npm run db:plan`，再用独立 `MIGRATION_DB_USER` 与 `MIGRATION_DB_PASSWORD` 执行 `node --env-file=/path/to/migration.env server/migrate.js --apply`。迁移可重复执行。MySQL 的 DDL 准备阶段会取得数据库迁移锁。逐条 DDL 提交。新增列使用 MySQL 的 INSTANT 模式，必要的新增索引使用 INPLACE 在线模式，避免退回复制重建原表。请预留维护窗口，避免大表 ALTER 等待线上元数据锁。
3. 对照两张业务表的行数、主键范围、原索引和外键，并验证代表性的旧账号可凭原密码登录。管理员在现有库执行同一迁移，然后用应用账号运行 `npm run db:verify` 核验结构、外键和数据归属。
4. 服务继续使用原 `exam_app` 和现有 SELECT、INSERT、UPDATE、DELETE 权限。管理员的迁移配置单独保管。应用启动只读数据库结构并检查会话、导入表就绪。

## 阿里云 RDS 备份和切换

1. 在私网可达的 RDS MySQL 测试库创建空的 `zhejiang_exam`。使用有备份权限的本地管理员导出 InnoDB 一致性快照。执行时输入密码，备份文件包含密码哈希与私人词条，目录和文件均需限权。
   ```sh
   umask 077
   mysqldump --host=127.0.0.1 --user=backup_user --password \
     --single-transaction --quick --no-tablespaces --set-gtid-purged=OFF \
     --skip-add-drop-table --skip-add-locks zhejiang_exam > zhejiang_exam.sql
   ```
2. 在受控的 ECS 或迁移主机上，通过 TLS 私网连接把该备份导入空的 RDS 数据库。目标先确认无业务表。若 RDS 已有业务数据，先在另一空库演练并制定合并策略。
   ```sh
   mysql --host=实际RDS私网主机名 --user=restore_user --password \
     --ssl-mode=VERIFY_IDENTITY --ssl-ca=/path/to/rds-ca.pem \
     zhejiang_exam < zhejiang_exam.sql
   ```
3. 在恢复库运行只读检查和增量迁移，对照源库行数、主键和外键，并核验代表性账号密码和词条。已有会话如果一并恢复，重新登录也可以建立会话。可以由账号持有人决定是否沿用旧签名密钥。检查 RDS 自动备份和恢复。
4. 正式切换前暂停源站写入，生成最后一次备份并恢复到确认空白的生产目标，重复检查和迁移后再切换应用连接。先用 HTTPS 测试健康、登录、读写、跨设备，再开放写入。保留旧库和备份。若切换后已经收到新写入，回退前先处理这些变更，避免丢失新增收藏。

浏览器本地单词与 MySQL 数据分别迁移。浏览器收藏通过首次登录导入，或从旧域名导出后到新站导入。参见 [阿里云部署](deploy-alibaba.md)。
