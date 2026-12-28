# Windows PowerShell 5.1。生产库与私有桶备份，默认保留十四天。
[CmdletBinding()]
param(
    [string]$BackupRoot = $env:FTW_BACKUP_ROOT,
    [ValidateRange(1,36500)][int]$RetentionDays = 14
)
. (Join-Path $PSScriptRoot 'snapshot.ps1')
if ([string]::IsNullOrWhiteSpace($BackupRoot)) { throw '请指定受保护的 -BackupRoot 或 FTW_BACKUP_ROOT。' }
$root = [IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($BackupRoot)).FullName.TrimEnd('\')
if ($root.Length -le 3 -or $root -eq $ProjectRoot -or $root.StartsWith($ProjectRoot + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw '请在项目外指定独立备份目录，不可使用盘符根目录。'
}
$id = [Guid]::NewGuid().ToString('N')
$name = 'ftw-' + [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss') + '-' + $id.Substring(0,8)
$stage = Join-Path $root ($name + '.partial')
$archive = '/tmp/ftw-' + $id + '.dump'
Push-Location -LiteralPath $ProjectRoot
try {
    New-Item -Path $stage -ItemType Directory -ErrorAction Stop | Out-Null
    # 在容器内生成压缩文件，防止 Windows PowerShell 管道损坏二进制内容。
    try {
        Invoke-FtwCompose -Arguments @('exec','-T','postgres','pg_dump','-U','ftw','-Fc','-f',$archive,'ftw')
        Invoke-FtwCompose -Arguments @('exec','-T','postgres','pg_restore','--list',$archive)
        Invoke-FtwCompose -Arguments @('cp',('postgres:' + $archive),(Join-Path $stage 'ftw.dump'))
    } finally {
        Invoke-FtwCompose -Arguments @('exec','-T','postgres','rm','-f',$archive)
    }
    Invoke-FtwBucket -Folder $stage -Mode backup
    $manifest = foreach ($file in (Get-FtwSnapshotFiles -Folder $stage | Sort-Object Name)) {
        (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash + '  ' + $file.Name
    }
    [IO.File]::WriteAllLines((Join-Path $stage 'manifest.sha256'), [string[]]$manifest, [Text.Encoding]::ASCII)
    $count = Test-FtwSnapshot -Folder $stage
    [IO.Directory]::Move($stage, (Join-Path $root $name))
    $cutoff = [DateTime]::UtcNow.AddDays(-$RetentionDays)
    $removed = 0
    foreach ($old in (Get-ChildItem -LiteralPath $root -Directory)) {
        if ($old.Name -cnotmatch '^ftw-\d{8}-\d{6}-[0-9a-f]{8}$' -or $old.LastWriteTimeUtc -ge $cutoff -or
            $old.Parent.FullName -ne $root -or ($old.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            -not (Test-Path -LiteralPath (Join-Path $old.FullName 'manifest.sha256') -PathType Leaf)) { continue }
        # 只删除本脚本格式的平面目录，拒绝未知文件、子目录和软链接。
        $known = @(Get-FtwSnapshotFiles -Folder $old.FullName)
        if ($known.Name -notcontains 'ftw.dump' -or $known.Name -notcontains 'objects.json') { continue }
        foreach ($file in $known) { Remove-Item -LiteralPath $file.FullName -Force }
        Remove-Item -LiteralPath (Join-Path $old.FullName 'manifest.sha256') -Force
        [IO.Directory]::Delete($old.FullName, $false)
        $removed++
    }
    Write-Output "备份成功 $name，私有对象 $count 个，SHA-256 通过，清理 $removed 份过期备份。"
} finally { Pop-Location }
