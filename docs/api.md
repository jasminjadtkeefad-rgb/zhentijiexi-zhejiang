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
| PATCH /api/wordbook/:id | 有效会话，`{word,reviewCount,rating}` 或 `{word,reviewCount,starred}` | 200，`{item}`，返回保存后的复习状态 |
| DELETE /api/wordbook/:id | 有效会话 | 204 |
| GET /api/practice/:year/:unit | 有效会话，年份和单元必须存在于题库 | 200，`{revision,sheet:{answers,strokes}}`，首次读取版本为 0 |
| PUT /api/practice/:year/:unit | 有效会话，`{revision,answers,strokes}` | 200，`{revision}`，有并发修改时返回 409 |
| GET /api/word-marks | 有效会话 | 200，`{marks:[{word,color}]}`，只返回当前账号的标记 |
| PUT /api/word-marks | 有效会话，`{word,color}` | 204，设置或替换单词颜色，传 `color:null` 清除该词的标记 |
| GET /api/settings | 有效会话 | 200，`{sidebar,pos,revision}`，尚未设置的字段为 null |
| PATCH /api/settings | 有效会话，`{key,value,ifUnset?}` | 200，返回当前设置。支持 sidebar 的 expanded/collapsed 和 pos 的 on/off。按字段写入。网络异常时，已登录用户在此设备变更的偏好按账号暂存，重连后重试。 |
| POST /api/wordbook/import | 有效会话，`{importId,items}` | 200，`{added,alreadyImported}` |

`user` 包含 `id`、`username` 和 `createdAt`，已迁移账号还返回本人的 `legacyId`。旧用户名按原 NFKC 规则登录。新注册用户名为 3–32 位 ASCII 字母、数字、下划线或连字符，比较时忽略大小写。密码至少 8 个字符，UTF-8 最多 72 字节。服务器用 bcrypt 保存密码哈希。JWT 通过 HttpOnly、SameSite=Lax 的 Cookie 传递，有效期七天，旧 PBKDF2 密码在验证成功后升级，长密码使用带版本标识的全长预哈希。生产使用带 Secure 的 `__Host-` Cookie。注销立即撤销对应会话。

单词对象的必填字段为 `word`，可选项为 `label`、`lemma`、`pos`、`gloss`、`zhContext`。有英文原句时成对提交 `sourceSentence` 和 `sourceOffset`。原句最多 4096 个 UTF-16 代码单元，偏移量从 0 开始，目标位置的文本须与显示拼写匹配。未提供 `label` 时使用原拼写。响应还包含字符串类型的 `id` 和 `createdAt`。导入使用客户端持久化的 UUID v4，整批原子提交，重复的 `importId` 返回已有回执。已有云端词条保留原值。前端附带 `X-Wordbook-Account` 校验当前页面的账号，避免多标签页切换账号时提交到其他账号。

复习时传回最新的 `word` 和 `reviewCount`。自评 `rating` 可选 `again`（不认识）、`fuzzy`（模糊）、`familiar`（熟悉）。服务端按当前时间计算复习阶段 `reviewStage` 和 UTC 时间 `nextReviewAt`，递增 `reviewCount`。另一台设备先提交时返回 409 `REVIEW_CHANGED`，重新读取单词本后继续。单独设置布尔值 `starred` 可添加或取消重点标记，复习次数和时间独立保留。同一单词修改释义时保留学习记录，替换为其他单词时按新词处理。

错误形如 `{"error":{"code":"AUTH_REQUIRED","message":"请先登录。"}}`。400 用于参数错误，401 用于无效会话或登录凭据错误，403 用于拒绝跨域来源，404 也用于请求非本人的词条，409 用于重复用户名、冲突或账号切换，413 用于请求过大，429 用于请求限流，503 用于数据库连接暂不可用。限流按客户端 IP，认证路径共用每 15 分钟 20 次的预算，API 通用预算为每分钟 180 次。同一 IP 与用户名组合另有 MySQL 共享的 15 分钟 8 次限制。IP 总预算在进程内计数，多实例扩容时需在入口统一配置。来源校验适用于写请求；无 Origin 的客户端发送 JSON，或在无正文 POST（如退出）中附带 `X-Zhejiang-Request: 1`。

## 单词标记

`word` 长度为 1 至 80，首尾须为英文字母，内部可包含英文字母、句点、连字符和撇号。存储时转换为小写并统一使用直撇号。`color` 仅接受 `yellow`、`green`、`blue`、`purple`、`pink` 或显式的 `null`。无效输入返回 400。每次只更新当前账号的一个词，同词以最后一次成功写入为准。同步请求携带 `X-Wordbook-Account`，会话账号变化时返回 409。标记无需先收藏，清除标记不删除单词本记录。

## 试卷作答与笔迹

浙江卷年份取 2013 至 2026，沿用 `r1` 至 `r4`、`gap`、`bank`、`cloze`、`short`、`c2e`、`e2c` 或 `writing`。其他省份从各自的 `catalog.json` 选取当年的 `sheetId`。河南、山东、四川、辽宁、江苏的标识前缀依次为 `hn-`、`sd-`、`sc-`、`ln-`、`js-`。所有键均适配已有 8 字符的 `unit_id` 字段。六省单词本使用同一组 `/api/wordbook` 接口与用户标识。

江苏 2012 年两套选题的翻译分别使用 `js-c2e` 和 `js-c2eb`，写作使用 `js-write` 和 `js-writb`，各自拥有独立版本号。选编题使用源题号，标记 `local: true` 的无题号题目使用本节内的 `n` 保存。未收录的年份或小节返回 404，提交缺失的题号或无效选项返回 400。

客户端发送同源请求和当前账号的 `X-Wordbook-Account` 请求头。服务端根据会话确定归属。每次提交整节数据，保留答案并发送空数组 `strokes: []` 即可删除本节笔迹。

- `answers` 按题号保存选择的字母或输入的文本。作文键为 `writing`，最多 20000 个 UTF-16 代码单元，其他文本每题最多 3000 个。
- 河南判断题使用 `A` 和 `B` 表示对错。带有选项的改错题（2011—2014 年）另外使用 `题号-fix` 保存改正内容，例如 `{"91":"B","91-fix":"to"}`。
- 山东卷术语匹配的第一空使用题号，第二空使用 `题号-2`。例如 2004 年第 51 题的两空可提交 `{"51":"A","51-2":"B"}`。英汉匹配按原卷分组选取选项，服务端按题号校验。
- `strokes` 是最多 3000 条路径的数组，每条包含印刷文字或作答框的索引 `pin`、色号 `color`（0–5）、线宽 `width`（2、4、7 或 14）和交替排列的整数坐标 `points`。坐标相对于锚点左上角，文字按字号、图片和作答框按宽高，以千分之一为单位。每节上限 120000 个坐标点，请求体上限 3 MiB。接口不接收 SVG 代码。
- PUT 携带读取到的 `revision`，写入成功后版本加一。网络中断后原样重试返回已提交的版本。若其他设备已更新则返回 `SHEET_CHANGED`，前端提示用户选择并确认要保留的版本。
