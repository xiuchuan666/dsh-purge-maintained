# uninstall.ps1 — dsh-purge 一键卸载（Windows）
#
# 做四件事：还原宿主补丁 / shim → 从 profile 摘掉依赖与 pnpm-lock 记录 →
# 删除插件目录与数据目录 → 重启宿主。不碰 sessions/、credentials、回滚点（除非 -PurgeBackups）。
#
# 用法：
#   .\uninstall.ps1
#   .\uninstall.ps1 -Profile desktop -DryRun
#   .\uninstall.ps1 -PurgeBackups        # 连 plugin-backups\dsh-purge 一起清掉（不可恢复）
#   .\uninstall.ps1 -NoRestart
param(
  [string]$Profile = "desktop",
  [string]$DshHome = "",
  [switch]$DryRun,
  [switch]$PurgeBackups,
  [switch]$NoRestart,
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

  $srcDir = $scriptDir
  if (-not (Test-RepoRoot $scriptDir)) {
    # 不在仓库里（只拿了这一个脚本）：从 GitHub 拉 main.zip 取引擎
    if (-not $Repo) {
      if ($env:DSH_PURGE_REPO) { $Repo = $env:DSH_PURGE_REPO } else { $Repo = "xiuchuan666/dsh-purge-maintained" }
    }
    $url = "https://github.com/$Repo/archive/refs/heads/main.zip"
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ("dsh-purge-oneclick-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    $zipPath = Join-Path $tmp "dsh-purge-main.zip"
    Write-Host "==> 从 GitHub 下载：$url" -ForegroundColor Cyan
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}
    try {
      Invoke-WebRequest -Uri $url -OutFile $zipPath -UseBasicParsing
    } catch {
      throw "下载失败：$url — $($_.Exception.Message)（可先 git clone 仓库再运行仓库里的 uninstall.ps1）"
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

  $engineArgs = @((Join-Path $srcDir "scripts\oneclick.mjs"), "uninstall")
  if ($DshHome) { $engineArgs += @("--home", $DshHome) }
  $engineArgs += @("--profile", $Profile)
  if ($srcDir -ne $scriptDir) { $engineArgs += @("--src", $srcDir) }
  if ($DryRun) { $engineArgs += "--dry-run" }
  if ($PurgeBackups) { $engineArgs += "--purge-backups" }
  if ($NoRestart) { $engineArgs += "--no-restart" }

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
