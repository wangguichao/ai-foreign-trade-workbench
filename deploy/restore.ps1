# Windows PowerShell 5.1。校验、停写核对与交互确认均先于任何生产数据写入。
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Snapshot,
    [switch]$DryRun
)
. (Join-Path $PSScriptRoot 'snapshot.ps1')
$folder = (Get-Item -LiteralPath $Snapshot -Force).FullName
$count = Test-FtwSnapshot -Folder $folder
Write-Output "清单、数据库归档头与 $count 个私有对象完整性校验通过。"
if ($DryRun) {
    Write-Output '预演完成，未连接容器或写入数据。'
    return
}
if ((Read-Host '请核对目标生产项目、停写并保存当前备份。输入 RESTORE FTW 确认覆盖数据库') -cne 'RESTORE FTW') {
    throw '未确认，已取消。'
}
$archive = '/tmp/ftw-' + [Guid]::NewGuid().ToString('N') + '.dump'
Push-Location -LiteralPath $ProjectRoot
try {
    $running = @(Invoke-FtwCompose -Arguments @('ps','--status','running','--services') -ReturnOutput)
    if ($running -notcontains 'postgres' -or $running -notcontains 'minio' -or
        ($running | Where-Object { $_ -in @('api','worker','migrate') })) {
        throw '请先停止 API、任务进程与迁移，保留数据库和对象服务运行。'
    }
    try {
        Invoke-FtwCompose -Arguments @('cp',(Join-Path $folder 'ftw.dump'),('postgres:' + $archive))
        Invoke-FtwCompose -Arguments @('exec','-T','postgres','pg_restore','--list',$archive)
        # 先补齐不可变对象。遇到同名异内容拒绝覆盖，不修改数据库。
        Invoke-FtwBucket -Folder $folder -Mode restore
        Invoke-FtwCompose -Arguments @('exec','-T','postgres','pg_restore','-U','ftw','-d','ftw','--clean','--if-exists','--single-transaction','--exit-on-error','--no-owner','--no-acl',$archive)
        Invoke-FtwCompose -Arguments @('exec','-T','postgres','psql','-U','ftw','-d','ftw','-v','ON_ERROR_STOP=1','-c','UPDATE sessions SET revoked_at=now() WHERE revoked_at IS NULL')
    } finally {
        Invoke-FtwCompose -Arguments @('exec','-T','postgres','rm','-f',$archive)
    }
    Write-Output "恢复完成，对象 $count 个，历史会话已吊销。核验凭据和待发布任务后再恢复业务。"
} finally { Pop-Location }
