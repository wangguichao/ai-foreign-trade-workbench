# Windows PowerShell 5.1。共用生产 Compose 项目、归档格式与完整性校验。
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot

function Invoke-FtwCompose {
    param([string[]]$Arguments, [switch]$ReturnOutput)
    $docker = (Get-Command docker -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    # Compose 的常规进度也会写入 stderr。只根据原生进程退出码判断，避免记录凭据。
    $ErrorActionPreference = 'Continue'
    $result = & $docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml @Arguments 2>$null
    if ($LASTEXITCODE -ne 0) { throw ('生产 Compose 步骤失败，操作 ' + $Arguments[0]) }
    if ($ReturnOutput) { return $result }
}

function Invoke-FtwBucket {
    param([string]$Folder, [ValidateSet('backup','restore')][string]$Mode)
    $scriptPath = Join-Path $PSScriptRoot 'bucket.cjs'
    $mount = "$($Folder):/snapshot"
    if ($Mode -eq 'restore') { $mount += ':ro' }
    Invoke-FtwCompose -Arguments @('run','--rm','--no-deps','-T','-v',"$($scriptPath):/ftw/apps/api/bucket.cjs:ro",'-v',$mount,'api','node','apps/api/bucket.cjs',$Mode)
}

function Get-FtwSnapshotFiles {
    param([string]$Folder)
    $directory = Get-Item -LiteralPath $Folder -Force
    if (-not $directory.PSIsContainer -or ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw '备份目录必须是普通目录。'
    }
    foreach ($item in (Get-ChildItem -LiteralPath $Folder -Force)) {
        if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            $item.Name -cnotmatch '^(ftw\.dump|objects\.json|[a-f0-9]{64}\.blob|manifest\.sha256)$') {
            throw '快照包含非法文件或链接。'
        }
        if ($item.Name -ne 'manifest.sha256') { $item }
    }
}

function Test-FtwSnapshot {
    param([string]$Folder)
    $files = @(Get-FtwSnapshotFiles -Folder $Folder)
    $hashes = @{}
    foreach ($line in (Get-Content -LiteralPath (Join-Path $Folder 'manifest.sha256') -Encoding UTF8)) {
        if ($line -notmatch '^([a-f0-9]{64})  ([a-z0-9.]+)$' -or $hashes.ContainsKey($Matches[2])) {
            throw '校验清单无效。'
        }
        $hashes.Add($Matches[2], $Matches[1])
    }
    if ($hashes.Count -ne $files.Count -or -not $hashes.ContainsKey('ftw.dump') -or -not $hashes.ContainsKey('objects.json')) {
        throw '快照缺少归档或文件数量不符。'
    }
    foreach ($file in $files) {
        if ((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ne $hashes[$file.Name]) {
            throw 'SHA-256 不匹配，已停止。'
        }
    }
    $stream = [IO.File]::OpenRead((Join-Path $Folder 'ftw.dump'))
    try {
        $header = New-Object byte[] 5
        if ($stream.Read($header, 0, 5) -ne 5 -or [Text.Encoding]::ASCII.GetString($header) -cne 'PGDMP' -or $stream.Length -le 5) {
            throw '数据库归档格式不正确。'
        }
    } finally { $stream.Dispose() }
    $index = Get-Content -LiteralPath (Join-Path $Folder 'objects.json') -Encoding UTF8 -Raw | ConvertFrom-Json
    if ($index.version -ne 1 -or $index.objects -isnot [array] -or $index.objects.Count -ne ($files.Count - 2)) {
        throw '对象索引不完整。'
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    $seen = @{}
    try {
        foreach ($entry in $index.objects) {
            if ([string]::IsNullOrEmpty($entry.key)) { throw '缺少对象键。' }
            $digest = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($entry.key))
            $name = [BitConverter]::ToString($digest).Replace('-', '') + '.blob'
            if ($seen.ContainsKey($name) -or -not $hashes.ContainsKey($name) -or $entry.sha256 -ne $hashes[$name]) {
                throw '对象索引与快照不匹配。'
            }
            $seen[$name] = $true
        }
    } finally { $sha.Dispose() }
    return $index.objects.Count
}
