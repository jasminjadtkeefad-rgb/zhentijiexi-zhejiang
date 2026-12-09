# Windows 本地开发

使用已安装的 MySQL 8.4、Node.js 22.13+ LTS 与 VS Code。在 VS Code 中打开项目目录，使用 PowerShell 终端。下列 npm 命令使用 Windows 自带的 `npm.cmd` 入口。

## 从一条命令开始

在 VS Code 中打开仓库，选择 PowerShell 终端。

| 任务 | 命令 | 会发生什么 |
| --- | --- | --- |
| 首次验收或更新后复测 | `.\site.cmd test` | 使用现有 mysqld.exe 启动专用 MySQL 8.4 进程，创建临时 `zhejiang_exam_test`，运行建表、权限、账号、单词本、设置和 154 个入口的浏览器测试，完成后关闭该进程并清理其临时目录。 |
| 运行日常网站 | `.\site.cmd` | 按锁文件安装依赖，检查当前开发库与程序兼容性，构建并启动网站。默认打开地址为 `http://127.0.0.1:3000/`，按 Ctrl+C 停止。 |
| 只看待执行的结构变更 | `.\site.cmd check` | 执行只读计划和校验。发现缺表时退出，终端会显示需要管理员处理的 DDL。 |

验收模式只需现有 Node、MySQL Server 8.4 和 Chrome 或 Edge。它忽略日常项目的 `.env`，使用随机环回端口和新建的数据目录，初始化、迁移及清理均指向本次专用实例。原来的 Windows MySQL 服务可同时运行。首次安装依赖需要联网。若找不到程序，可显式指定路径，再执行同一条命令。

```powershell
$env:MYSQL_BIN = 'C:\Program Files\MySQL\MySQL Server 8.4\bin'
$env:CHROMIUM_PATH = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
```

**日常配置**优先读取已有 `.env`。默认连接 `exam_app@127.0.0.1:3306/zhejiang_exam`。首次缺少数据库密码时只提示输入一次，缺少 JWT 密钥时自动生成。两者分别由 Windows DPAPI 加密保存在当前用户的 `%LOCALAPPDATA%\ZhejiangExam` 下，绑定当前设备与用户。启动器重用现有 JWT。数据库密码变更后，可更新已有 `.env` 的 `DB_PASSWORD`，或删除对应配置目录中单独的 `mysql.dpapi` 重新输入。其他私有配置文件也可通过 `.\site.cmd check -ConfigFile C:\secure\exam.env` 指定。启动和检查步骤会显示待执行 DDL；实际结构调整使用下面的独立管理员流程。

## 手动配置与只读检查（可选）

```powershell
node --version
npm.cmd ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
code .env
```

在 `.env` 中使用 `DB_HOST=127.0.0.1`、`DB_PORT=3306`、`DB_NAME=zhejiang_exam` 和 `DB_USER=exam_app`，填写现有数据库密码。首次生成 JWT 密钥可以用下面的命令，仅填充空的 `JWT_SECRET` 行。

```powershell
$settingsPath = (Resolve-Path .env).Path
$settingsText = [IO.File]::ReadAllText($settingsPath)
if ($settingsText -match '(?m)^JWT_SECRET=\r?$') {
  $sessionSecret = node -p "require('node:crypto').randomBytes(48).toString('hex')"
  $settingsText = $settingsText -replace '(?m)^JWT_SECRET=\r?$', "JWT_SECRET=$sessionSecret"
  [IO.File]::WriteAllText($settingsPath, $settingsText, [Text.UTF8Encoding]::new($false))
  Remove-Variable sessionSecret, settingsText
}
npm.cmd run db:check
npm.cmd run db:plan
```

`db:check` 输出表结构和汇总数量。`db:plan` 显示待执行 SQL，两者均使用应用账号只读查询。MySQL 的 `caching_sha2_password` 首次通过 TCP 登录需要已验证的 TLS 或可信服务器 RSA 公钥。本机可将 MySQL 数据目录中的 **public_key.pem** 复制到仅你可管理的位置，在 `.env` 中设置 `DB_SERVER_PUBLIC_KEY_FILE=C:/secure/mysql-public_key.pem`。RDS 使用私网主机名、`DB_TLS=1` 与官方 CA。

## 备份和管理员迁移

在当前仓库和 Web 目录以外建立私人备份目录。以下命令使用 MySQL 自带的客户端工具。若 PowerShell 找不到它们，将安装目录的 `bin` 添加到当前终端的 PATH，例如 `$env:Path += ';C:\Program Files\MySQL\MySQL Server 8.4\bin'`。

```powershell
$backupDir = Join-Path $env:LOCALAPPDATA 'ZhejiangExam\Backups'
New-Item -ItemType Directory -Force $backupDir | Out-Null
$principal = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
icacls $backupDir /inheritance:r /grant:r "${principal}:(OI)(CI)F"
$dumpFile = Join-Path $backupDir ("zhejiang_exam_" + (Get-Date -Format yyyyMMdd_HHmmss) + ".sql")
if (Test-Path $dumpFile) { throw '备份文件已经存在' }
mysqldump.exe --host=127.0.0.1 --user=backup_user --password --single-transaction --quick --no-tablespaces --set-gtid-purged=OFF --skip-add-drop-table --skip-add-locks "--result-file=$dumpFile" zhejiang_exam
if ($LASTEXITCODE -ne 0) { throw '请检查备份错误，再继续迁移' }
Get-FileHash -Algorithm SHA256 $dumpFile
```

用你获授权的备份账号替代 `backup_user`。客户端直接写入文件，避免 PowerShell 重定向改变 SQL 编码。先由管理员将备份恢复到**新建的空白演练库**。在 mysql.exe 交互界面用 `USE 演练库名` 和 `SOURCE C:/实际路径/备份.sql`，核对行数和旧账号后再安排本机正式迁移。

```powershell
if (!(Test-Path .env.migration)) { Copy-Item .env.migration.example .env.migration }
code .env.migration
npm.cmd run db:migrate
if ($LASTEXITCODE -ne 0) { throw '迁移未完成，请核对数据库和管理账号权限' }
npm.cmd run db:verify
```

`.env.migration` 的服务器、库名、TLS 或公钥设置应与目标库一致。`DB_USER=exam_app` 标识运行账号。`MIGRATION_DB_USER` 和 `MIGRATION_DB_PASSWORD` 填写独立数据库管理员的凭据。请通过文件 ACL 限制两个环境文件的读取。若只有应用账号，请把只读计划交给管理员。平时运行网站只使用 `.env`。

## 旧浏览器收藏

已确认旧 Cloudflare 站点没有真实用户，本次上线跳过 D1 服务端导入。原有单词仍可在同一浏览器首次登录后导入，换域名可导入私人 JSON。跨来源转移和历史工具说明见 [浏览器数据与 D1 工具](d1-migration.md#旧域名上仅存于浏览器的数据)。

## 手动启动与更新（可选）

```powershell
npm.cmd run build
npm.cmd start
```

在浏览器访问 `http://127.0.0.1:3000/`。另开终端运行 `Invoke-RestMethod http://127.0.0.1:3000/api/health`，预期 `database` 为 `connected`。前端改动后重新构建，后端改动后重启 Node。保留 MySQL 数据目录和私有环境文件。

| 现象 | 处理 |
| --- | --- |
| Access denied | 核对 `exam_app@127.0.0.1`、密码与端口。DDL 由独立管理员运行。 |
| 测试环境变量覆盖文件 | Node 优先使用进程现有变量。打开新的 PowerShell 窗口并核对目标库。 |
| 缺少表、字段或外键 | 用 `db:plan` 查看，再按上面的管理员流程处理。 |
| RSA 或证书校验失败 | 核对本机公钥来源或 RDS CA、主机名和时钟。 |
| EADDRINUSE | `Get-NetTCPConnection -LocalPort 3000` 查看占用，或在 `.env` 更改 `PORT` 并使用相应访问地址。 |
| 测试提示数据库名须以 _test 结尾 | API 和迁移回归写入合成数据，请使用独立测试库。常规开发继续使用 `zhejiang_exam`。 |
| 浏览器自动化找不到 Chrome | 设置 `$env:CHROMIUM_PATH` 为本机 Chrome 或 Edge 的可执行文件路径，再运行 `.\site.cmd test`。 |
