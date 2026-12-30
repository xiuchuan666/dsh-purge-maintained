# install.ps1 — dsh-purge 一键安装 / 更新 / 回滚（Windows）
#
# 用法（在本仓库目录里）：
#   .\install.ps1                        # 从当前仓库打包安装 / 更新（默认 desktop profile）
#   .\install.ps1 -Force -Apply          # 一键安装.bat 走的就是这条：强制重装并立刻应用补丁
#   .\install.ps1 -Profile web           # 装到 web profile
#   .\install.ps1 -LocalZip .\dsh-purge-maintained-main.zip   # 用离线 zip
#   .\install.ps1 -DryRun                # 只检查，不落盘
#   .\install.ps1 -Doctor                # 只读诊断
#   .\install.ps1 -ListBackups           # 列出回滚点
#   .\install.ps1 -Restore 20261230-201530   # 回滚到某个回滚点
#
# 真正的逻辑在 scripts\oneclick.mjs（Node）。这个脚本只做三件事：找 node、
# 必要时从 GitHub 下载 main.zip（或解压 -LocalZip）、把参数转发给引擎。
param(
  [string]$Profile = "desktop",
  [string]$DshHome = "",
  [string]$LocalZip = "",
  [switch]$DryRun,
  [switch]$Force,
  [switch]$Apply,
  [switch]$NoBackup,
  [switch]$NoRestart,
  [switch]$ListBackups,
  [string]$Restore = "",
  [switch]$Doctor,
  [switch]$Remote,
  [string]$Repo = ""
)

$ErrorActionPreference = "Stop"
$Plugin = "dsh-purge"

function Find-Node {
  $cands = @()
  if ($env:DSH_PURGE_NODE) { $cands += $env:DSH_PURGE_NODE }
  $homes = @()
  if ($DshHome) { $homes += $DshHome }
  if ($env:DSH_HOME) { $homes += $env:DSH_HOME }
  if ($env:USERPROFILE) { $homes += (Join-Path $env:USERPROFILE ".dsh") }
  foreach ($h in $homes) {
    $cands += (Join-Path $h "dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe")
    $cands += (Join-Path $h "dsh-runtimes\dsh-primary-runtime\dependencies\node\node.exe")
  }
  $roots = @()
  if ($env:DSH_DESKTOP_INSTALL) { $roots += $env:DSH_DESKTOP_INSTALL }
  if ($env:LOCALAPPDATA) { $roots += (Join-Path $env:LOCALAPPDATA "Programs\DeepSeek Harness") }
  if ($env:ProgramFiles) { $roots += (Join-Path $env:ProgramFiles "DeepSeek Harness") }
  foreach ($r in $roots) {
    $cands += (Join-Path $r "resources\runtime\primary-runtime\dependencies\node\bin\node.exe")
    $cands += (Join-Path $r "resources\runtime\primary-runtime\dependencies\node\node.exe")
  }
  foreach ($c in $cands) {
    if ($c -and (Test-Path -LiteralPath $c -PathType Leaf)) { return $c }
  }
  $sys = Get-Command node -ErrorAction SilentlyContinue
  if ($sys) { return $sys.Source }
  if ($env:DSH_NODE_EXECUTABLE -and ((Split-Path -Leaf $env:DSH_NODE_EXECUTABLE) -match '^node(\.exe)?$') -and (Test-Path -LiteralPath $env:DSH_NODE_EXECUTABLE -PathType Leaf)) {
    return $env:DSH_NODE_EXECUTABLE
  }
  return $null
}

function Test-RepoRoot([string]$dir) {
  if (-not $dir) { return $false }
  if (-not (Test-Path -LiteralPath (Join-Path $dir "package.json") -PathType Leaf)) { return $false }
  if (-not (Test-Path -LiteralPath (Join-Path $dir "scripts\oneclick.mjs") -PathType Leaf)) { return $false }
  try {
    $pj = Get-Content -LiteralPath (Join-Path $dir "package.json") -Raw -Encoding UTF8 | ConvertFrom-Json
    return ($pj.name -eq $Plugin)
  } catch {
    return $false
  }
}

$exitCode = 0
$tmp = ""
try {
  $scriptPath = $PSCommandPath
  if (-not $scriptPath) { $scriptPath = $MyInvocation.MyCommand.Path }
  $scriptDir = ""
  if ($scriptPath) { $scriptDir = Split-Path -Parent $scriptPath }

  $useRemote = [bool]$Remote -or ($LocalZip -ne "") -or (-not (Test-RepoRoot $scriptDir))
  $srcDir = $scriptDir
  if ($useRemote) {
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ("dsh-purge-oneclick-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    $zipPath = ""
    if ($LocalZip) {
      if (-not (Test-Path -LiteralPath $LocalZip -PathType Leaf)) { throw "zip 不存在：$LocalZip" }
      $zipPath = (Resolve-Path -LiteralPath $LocalZip).ProviderPath
      Write-Host "==> 使用本地包 $zipPath" -ForegroundColor Cyan
    } else {
      if (-not $Repo) {
        if ($env:DSH_PURGE_REPO) { $Repo = $env:DSH_PURGE_REPO } else { $Repo = "xiuchuan666/dsh-purge-maintained" }
      }
      $url = "https://github.com/$Repo/archive/refs/heads/main.zip"
      $zipPath = Join-Path $tmp "dsh-purge-main.zip"
      Write-Host "==> 从 GitHub 下载最新版：$url" -ForegroundColor Cyan
      try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}
      try {
        Invoke-WebRequest -Uri $url -OutFile $zipPath -UseBasicParsing
      } catch {
        throw "下载失败：$url — $($_.Exception.Message)（可先 git clone 仓库再运行仓库里的 install.ps1，或用 -LocalZip 离线包）"
      }
    }
    Write-Host "==> 解压" -ForegroundColor Cyan
    Expand-Archive -Path $zipPath -DestinationPath $tmp -Force
    $found = $null
    if (Test-RepoRoot $tmp) { $found = $tmp }
    else {
      $cand = Get-ChildItem -LiteralPath $tmp -Directory | Where-Object { Test-RepoRoot $_.FullName } | Select-Object -First 1
      if ($cand) { $found = $cand.FullName }
    }
    if (-not $found) { throw "zip 结构异常：找不到 dsh-purge 源码目录（缺 package.json / scripts/oneclick.mjs）" }
    $srcDir = $found
  }

  $node = Find-Node
  if (-not $node) { throw "找不到 node（需要 Node.js >= 24；装了 DSH 桌面端的话自带 node 应在 dsh-runtimes 下，或安装系统 Node 并加入 PATH）" }

  $cmd = "install"
  if ($Doctor) { $cmd = "doctor" } elseif ($ListBackups) { $cmd = "backups" } elseif ($Restore) { $cmd = "restore" }

  $engineArgs = @((Join-Path $srcDir "scripts\oneclick.mjs"), $cmd)
  if ($cmd -eq "restore") { $engineArgs += $Restore }
  if ($cmd -eq "install" -or $cmd -eq "doctor") {
    if ($DshHome) { $engineArgs += @("--home", $DshHome) }
    $engineArgs += @("--profile", $Profile)
  } elseif ($cmd -eq "backups" -or $cmd -eq "restore") {
    if ($DshHome) { $engineArgs += @("--home", $DshHome) }
  }
  if ($cmd -eq "install") {
    if ($srcDir -ne $scriptDir) { $engineArgs += @("--src", $srcDir) }
    if ($DryRun) { $engineArgs += "--dry-run" }
    if ($Force) { $engineArgs += "--force" }
    if ($Apply) { $engineArgs += "--apply" }
    if ($NoBackup) { $engineArgs += "--no-backup" }
    if ($NoRestart) { $engineArgs += "--no-restart" }
  } elseif ($cmd -eq "restore" -and $NoRestart) {
    $engineArgs += "--no-restart"
  }

  & $node @engineArgs
  $exitCode = $LASTEXITCODE
} catch {
  Write-Host "    [X] $($_.Exception.Message)" -ForegroundColor Red
  $exitCode = 3
} finally {
  if ($tmp -and (Test-Path -LiteralPath $tmp)) {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}
exit $exitCode
