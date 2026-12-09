param([ValidateSet('start', 'check', 'test')][string]$Action = 'start', [string]$ConfigFile = '.env')
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

function Get-LocalSecret($Path, $Create) {
    if (!(Test-Path -LiteralPath $Path)) {
        $secret = & $Create
        $encrypted = ConvertFrom-SecureString $secret
        $temp = "$Path.$([guid]::NewGuid()).tmp"
        try {
            [IO.File]::WriteAllText($temp, $encrypted)
            try { [IO.File]::Move($temp, $Path) }
            catch { if (![IO.File]::Exists($Path)) { throw } }
        } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
    }
    $secure = ConvertTo-SecureString ([IO.File]::ReadAllText($Path))
    return (New-Object System.Net.NetworkCredential('', $secure)).Password
}

try {
    if ($Action -ne 'test') {
        $raw = & node scripts/windows.mjs config $ConfigFile
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        $config = $raw | ConvertFrom-Json
        if (!$config.hasPassword -or !$config.hasSecret) {
            $directory = Join-Path $env:LOCALAPPDATA ("ZhejiangExam\" + $config.profile)
            [IO.Directory]::CreateDirectory($directory) | Out-Null
            if (!$config.hasPassword) {
                $env:ZHEJIANG_LOCAL_PASSWORD = Get-LocalSecret (Join-Path $directory 'mysql.dpapi') {
                    $value = Read-Host ("MySQL password for " + $config.user + " on " + $config.database) -AsSecureString
                    if (!$value.Length) { throw 'A MySQL application password is required.' }
                    $value
                }
            }
            if (!$config.hasSecret) {
                $env:ZHEJIANG_LOCAL_JWT = Get-LocalSecret (Join-Path $directory 'jwt.dpapi') {
                    $bytes = New-Object byte[] 48
                    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
                    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
                    ConvertTo-SecureString ([Convert]::ToBase64String($bytes)) -AsPlainText -Force
                }
            }
        }
    }
    & node scripts/windows.mjs $Action $ConfigFile
    exit $LASTEXITCODE
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    Remove-Item Env:ZHEJIANG_LOCAL_PASSWORD, Env:ZHEJIANG_LOCAL_JWT -ErrorAction SilentlyContinue
}
