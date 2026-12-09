# API

浏览器默认通过同一域名发送 `/api` 请求。对于身份验证，浏览器应发送 Cookie。带正文的 `POST`、`PUT` 和 `PATCH` 使用 `application/json`。响应为 JSON，204 响应无正文。个人数据响应带 `Cache-Control: no-store`。

| 方法与路径 | 请求 | 成功 |
| --- | --- | --- |
| GET /api/health | 无 | 200，`{status:"ok",database:"connected"}` |
| POST /api/auth/register | `{username,password}` | 201，`{user}`，设置会话 Cookie |
| POST /api/auth/login | `{username,password}` | 200，`{user}`，设置会话 Cookie |
| GET /api/auth/me | 有效会话 | 200，`{user}` |
| POST /api/auth/logout | 会话 Cookie | 204，撤销此会话并清除 Cookie |
| GET /api/wordbook | 有效会话 | 200，`{items}`，按收藏记录倒序 |
| POST /api/wordbook | 有效会话，单词对象 | 201 新增，200 已存在，两者均返回 `{item}` |
| PUT /api/wordbook/:id | 有效会话，完整单词对象 | 200，`{item}` |
| DELETE /api/wordbook/:id | 有效会话 | 204 |
| GET /api/settings | 有效会话 | 200，`{sidebar,pos,revision}`，尚未设置的字段为 null |
| PATCH /api/settings | 有效会话，`{key,value,ifUnset?}` | 200，返回当前设置。支持 sidebar 的 expanded/collapsed 和 pos 的 on/off。按字段写入。网络异常时，已登录用户在此设备变更的偏好按账号暂存，重连后重试。 |
| POST /api/wordbook/import | 有效会话，`{importId,items}` | 200，`{added,alreadyImported}` |

`user` 包含 `id`、`username` 和 `createdAt`，已迁移账号还返回本人的 `legacyId`。旧用户名按原 NFKC 规则登录。新注册用户名为 3–32 位 ASCII 字母、数字、下划线或连字符，比较时忽略大小写。密码至少 8 个字符，UTF-8 最多 72 字节。服务器用 bcrypt 保存密码哈希。JWT 通过 HttpOnly、SameSite=Lax 的 Cookie 传递，有效期七天，旧 PBKDF2 密码在验证成功后升级，长密码使用带版本标识的全长预哈希。生产使用带 Secure 的 `__Host-` Cookie。注销立即撤销对应会话。

单词对象的必填字段为 `word`，可选项为 `label`、`lemma`、`pos`、`gloss`、`zhContext`。未提供 `label` 时使用原拼写。响应还包含字符串类型的 `id` 和 `createdAt`。导入使用客户端持久化的 UUID v4，整批原子提交，重复的 `importId` 返回已有回执。已有云端词条保留原值。前端附带 `X-Wordbook-Account` 校验当前页面的账号，避免多标签页切换账号时提交到其他账号。

错误形如 `{"error":{"code":"AUTH_REQUIRED","message":"请先登录。"}}`。400 用于参数错误，401 用于无效会话或登录凭据错误，403 用于拒绝跨域来源，404 也用于请求非本人的词条，409 用于重复用户名、冲突或账号切换，413 用于请求过大，429 用于请求限流，503 用于数据库连接暂不可用。限流按客户端 IP，认证路径共用每 15 分钟 20 次的预算，API 通用预算为每分钟 180 次。同一 IP 与用户名组合另有 MySQL 共享的 15 分钟 8 次限制。IP 总预算在进程内计数，多实例扩容时需在入口统一配置。来源校验适用于写请求；无 Origin 的客户端发送 JSON，或在无正文 POST（如退出）中附带 `X-Zhejiang-Request: 1`。
