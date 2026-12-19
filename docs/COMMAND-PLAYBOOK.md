# 跨工具基础命令手册

以[核心准则](../AGENTS.md)控制范围，以[PRD](PRD-AI外贸工作台需求文档.md)决定验收。以下 PowerShell 块适用 Windows PowerShell 5.1。第一节在项目根目录可直接执行；第二节需要 Orca 协调会话，派发及消息会产生实际操作，仅在相应任务得到授权时使用。第三节是会话指令，第四节是未绑定的工程契约。

## 1　文档、离线原型与技术选型阶段的只读检查

从项目根目录在同一 PowerShell 会话顺序运行。原件哈希取自本次读取前的基线；不一致时停止并查明原因。

```powershell
Get-ChildItem -Force
$baseName = '中国商家出海痛点与外贸工作台机会调研-20261218'
$baseline = @{
    md = 'F6919BCDF6C930EB129107C314ADA7A2AD84F6AA8482BAAFE8CD943B50750DA9'
    docx = '47D45A333E3C879F74799B10C24E5AA44A6904AD15CC5BFEE0F0AF47F1613988'
}
foreach ($ext in $baseline.Keys) {
    $path = "$baseName.$ext"
    $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256 -ErrorAction Stop).Hash
    if ($hash -ne $baseline[$ext]) { throw "原件变化 $path" }
    "$path $hash"
}
```

检查[项目首页](../README.md)、项目文档（含 [GitHub 调研](RESEARCH-GitHub开源模块借鉴调研.md)和[架构基线 v0.2](ARCH-技术选型与系统架构方案.md)）、图册索引及其相对链接，再逐个检查原型目录文件。清单直接读取文件系统，包含根目录忽略规则，不依赖 Git 跟踪状态。外部仓库链接按调研所记 API 核验，以下块仅解析本地相对路径。

```powershell
$files = @(
    'README.md','AGENTS.md','GEMINI.md','.gitignore',
    'docs/RESEARCH-GitHub开源模块借鉴调研.md','docs/ARCH-技术选型与系统架构方案.md',
    '.agents/rules/project-guardrails.md',
    'docs/PRD-AI外贸工作台需求文档.md','docs/COMMAND-PLAYBOOK.md','docs/prototypes/README.md'
)
foreach ($file in $files) {
    $item = Get-Item -LiteralPath $file -ErrorAction Stop
    $body = Get-Content -LiteralPath $item.FullName -Raw -Encoding UTF8
    if ([string]::IsNullOrWhiteSpace($body)) { throw "空文档 $file" }
    $prose = [regex]::Replace($body, '(?ms)^`{3}[^\r\n]*\r?\n.*?^`{3}[^\r\n]*', '')
    foreach ($link in [regex]::Matches($prose, '\]\((?!https?://|#)([^)#]+)(?:#[^)]*)?\)')) {
        $target = Join-Path $item.DirectoryName $link.Groups[1].Value
        if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "断链 $file → $target" }
    }
    "$file OK"
}
```

以下块需本机 Node.js。检查所有原型文件非空，逐页检查模拟数据标注、HTML 引用与内联脚本，同时核对样式和 SVG 中的资源路径。预览站的动态页面和截图清单另外逐项解析。

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$root = Get-Item 'docs/prototypes'
$assets = Get-ChildItem -LiteralPath $root.FullName -File -Recurse
function Test-PrototypeReference($item, $ref) {
    if ($ref -match '^(?:[a-z][a-z0-9+.-]*:|//|[/\\])') { throw "非相对引用 $($item.Name) → $ref" }
    $local = ($ref -split '[?#]', 2)[0]
    if ($local -and !(Test-Path -LiteralPath (Join-Path $item.DirectoryName $local) -PathType Leaf)) {
        throw "原型断链 $($item.Name) → $ref"
    }
}
foreach ($item in $assets) {
    if (!$item.Length) { throw "空文件 $item" }
    if ($item.Extension -notin '.html','.css','.svg','.md') { continue }
    $body = Get-Content -LiteralPath $item.FullName -Raw -Encoding UTF8
    if ($item.Extension -eq '.html' -and !$body.Contains('模拟示例数据')) { throw "缺模拟标注 $item" }
    $markup = [regex]::Replace($body,'(?is)(<script\b[^>]*>).*?</script>', '$1</script>')
    foreach ($m in [regex]::Matches($markup, '(?i)(?:href|src)\s*=\s*["'']([^"'']+)["'']|url\(\s*["'']?([^)"'']+)|\]\(([^)]+)\)')) {
        $ref = ($m.Groups[1].Value + $m.Groups[2].Value + $m.Groups[3].Value).Trim()
        Test-PrototypeReference $item $ref
    }
    foreach ($m in [regex]::Matches($body,'(?is)<script\b[^>]*>(.*?)</script>')) {
        $m.Groups[1].Value | node --check -
        if ($LASTEXITCODE -ne 0) { throw "内联 JS 语法错误 $item" }
    }
}
$index = Get-Item 'docs/prototypes/index.html'
$catalog = Get-Content -LiteralPath $index.FullName -Raw -Encoding UTF8
foreach ($key in 'files','images') {
    $array = [regex]::Match($catalog,($key + '=(\[[^\]]+\])'))
    if (!$array.Success) { throw "缺目录清单 $key" }
    foreach ($entry in (ConvertFrom-Json $array.Groups[1].Value)) {
        $ref = if ($key -eq 'files') { "$entry.html" } else { "images/$entry.png" }
        Test-PrototypeReference $index $ref
    }
}
"原型文件 $($assets.Count) 个，外链 0，相对链接、模拟标注与内联 JS 检查通过"
```

定位原件与验收段落，逐项对照。关键词命中只能导航，审阅者仍需检查完整口径、公式及确认时序。

```powershell
Select-String -LiteralPath "$baseName.md",'docs/PRD-AI外贸工作台需求文档.md' -Encoding UTF8 -SimpleMatch -Pattern '12.86%','17.14%','10.26','待检','独立渠道','付费试点'
Select-String -LiteralPath 'AGENTS.md' -Encoding UTF8 -SimpleMatch -Pattern '未知','确定性','版本','脱敏','授权'
```

### 逐文件核对交付版本

在上述会话中执行。文本总行数使用 `(Get-Content -LiteralPath <文件> -Encoding UTF8).Count`，省略编码可能导致中文 Windows PowerShell 5.1 误读。用 `Get-FileHash -Algorithm SHA256` 对照实施者同版清单。清单包含两份只读原件，归档文件仅参与版本盘点，二进制行数记为不适用。若以后增加交付路径，同步补入清单。

```powershell
$archive = @('CLAUDE.md','.claude/commands/review-change.md','.claude/commands/check-prd-alignment.md')
$inventory = @(($files + $archive + @("$baseName.md","$baseName.docx") + $assets.FullName) | ForEach-Object { (Get-Item -LiteralPath $_ -ErrorAction Stop).FullName } | Sort-Object -Unique)
$manifest = foreach ($entry in $inventory) {
    $file = Get-Item -LiteralPath $entry -ErrorAction Stop
    $lines = if ($file.Name -eq '.gitignore' -or $file.Extension -in '.md','.html','.css','.svg','.js') {
        (Get-Content -LiteralPath $file.FullName -Encoding UTF8).Count
    } else { '不适用' }
    $sha = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256 -ErrorAction Stop).Hash
    [pscustomobject]@{Path=$file.FullName; Lines=$lines; SHA256=$sha}
}
$manifest | Format-List
```

## 2　当前 Orca 命令与有前提的派发模板

在本机 Orca 协调者会话使用本机运行时。先读版本匹配的指南；只有唤醒消息明确指示时才执行其 check 命令，不定时轮询。查看状态和 worker 列表是按需只读操作。

```powershell
$orcaExe = if ($env:ORCA_CLI_COMMAND) { $env:ORCA_CLI_COMMAND } elseif ($env:ORCA_DEV_REPO_ROOT) { 'orca-dev' } else { 'orca' }
& $orcaExe skills get orchestration
& $orcaExe status --environment local --json
& $orcaExe orchestration worker-list --environment local --json
```

Antigravity 负责规划协调和最终审核。自 2026-12-19 起本项目弃用 Claude Code。实施获准后在项目外备好一份 UTF-8 任务说明，首行写标题，正文指定 Codex 可改文件、交付、禁区、自检及验收条件。用户点名本机时末行写 `Placement: this machine (local), the user named it.`。本机文件夹项目使用 current。将手册代码另存为 .ps1 时使用 UTF-8 with BOM，便于 Windows PowerShell 5.1 解码。

```powershell
$orcaExe = if ($env:ORCA_CLI_COMMAND) { $env:ORCA_CLI_COMMAND } elseif ($env:ORCA_DEV_REPO_ROOT) { 'orca-dev' } else { 'orca' }
$implSpec = (Resolve-Path -LiteralPath (Read-Host 'Codex 任务说明文件路径') -ErrorAction Stop).Path
& $orcaExe orchestration worker-start --environment local --worktree current --agent codex --spec-file $implSpec --json
```

派发成功后读取回执并结束当前轮，等 Orca 唤醒。失败时按回执的恢复指引处理，保留原任务文件。以下为相互独立的按需模板。ID 取自实际回执；不要逐行执行整节。

**查看某次派发输出**

```powershell
$orcaExe = if ($env:ORCA_CLI_COMMAND) { $env:ORCA_CLI_COMMAND } elseif ($env:ORCA_DEV_REPO_ROOT) { 'orca-dev' } else { 'orca' }
$dispatchId = Read-Host '回执中的 dispatch ID'
& $orcaExe orchestration worker-read --environment local --dispatch $dispatchId
```

**把已批准的返工要求发给原实施者**

```powershell
$orcaExe = if ($env:ORCA_CLI_COMMAND) { $env:ORCA_CLI_COMMAND } elseif ($env:ORCA_DEV_REPO_ROOT) { 'orca-dev' } else { 'orca' }
$dispatchId = Read-Host '原实施者的 dispatch ID'
$fixNote = (Resolve-Path -LiteralPath (Read-Host 'UTF-8 返工要求文件路径') -ErrorAction Stop).Path
& $orcaExe orchestration send --environment local --to "dispatch:$dispatchId" --subject '修复已确认的评审问题' --body-file $fixNote
```

**按消息 ID 回答问题**

```powershell
$orcaExe = if ($env:ORCA_CLI_COMMAND) { $env:ORCA_CLI_COMMAND } elseif ($env:ORCA_DEV_REPO_ROOT) { 'orca-dev' } else { 'orca' }
$messageId = Read-Host '收到的问题消息 ID'
$answerFile = (Resolve-Path -LiteralPath (Read-Host 'UTF-8 答复文件路径') -ErrorAction Stop).Path
& $orcaExe orchestration reply --environment local --id $messageId --body-file $answerFile
```

worker 按自身任务前言给出的确切 task、dispatch 与 from 回报一次 worker_done。协调者区分“工作已结束”和“评审通过”，按[协调规程](../GEMINI.md)处理两轮返工。未获业务方决定的范围或生产权限不得写进答复。

## 3　会话触发指令模板

| 对象／动作 | 交给对应会话的指令 |
| --- | --- |
| Antigravity 需求评审 | 读取原件、PRD 和项目准则，按四阶段总体规划与当轮授权范围评审，列出缺失证据、允许文件与验收条件。列需业务决定事项，再按授权派发。 |
| Codex 实施 | 按任务说明列出的范围实现选定流程。复用已有结果，检查关键正常路径和必要失败边界，逐文件报告总行数与同版 SHA-256（二进制行数记为不适用），附命令、结果及待证项。 |
| Antigravity 亲自终审 | 收到 worker_done 后按第一节核对总行数和 SHA-256，亲自通读每份源码与文档、对照原件并运行必要只读检查。高分辨率逐张审阅全部交付图片，逐页检查原型效果。记录证据，禁止凭转述交付。 |
| Codex 返工 | 按终审问题、位置及关闭条件定向修复，回报受影响文件的新清单和证据。 |
| Antigravity 签收 | 亲自核对修订版、复验受影响路径及图片，两轮返工未闭合升级用户。必要证据齐备、问题闭合后方可交付。 |

## 4　工程质量门禁契约

**待脚手架初始化后绑定。** 下列为五个能力名称，当前无本地脚本、包管理器或 CI 绑定，不能作为现成命令执行。方案 A 脚手架建立时登记每项实际命令、工作目录、所需环境及成功条件。

| 契约名 | 绑定后的最小成功条件 |
| --- | --- |
| lint | 所改文件满足项目静态规范 |
| typecheck | 变更路径的类型与接口校验通过 |
| test | 关键正常路径及有影响的失败边界满足验收 |
| build | 目标运行环境构建产物成功 |
| formula-test | 十进制金额与舍入口径可重现 PRD 场景 A；场景 B 区分短少、待检、获批及到账，覆盖缺失费用与重复扣减边界 |

当前文档与离线原型阶段可报告文档、算式、命令文本和已实测的离线原型交互与截图。工程门禁实际绑定并运行后，方可报告对应实现通过。
