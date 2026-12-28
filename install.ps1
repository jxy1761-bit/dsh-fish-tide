#requires -Version 7.0
<#
.SYNOPSIS
  把 dsh-fish-tide（潮汐）安装到指定的 DSH profile。
.DESCRIPTION
  只修改 <DSH_HOME>/profiles/<Profile>/package.json（改前备份），并在该 profile 的 node_modules
  下建立指向插件目录的目录联接（Junction）。不会修改 DSH 本体，也不会删除插件数据。
  安装后请重启 DSH。需要 PowerShell 7（pwsh）。
.EXAMPLE
  pwsh -File .\install.ps1
  pwsh -File .\install.ps1 -Profile web -WhatIf
  pwsh -File .\install.ps1 -Uninstall
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$Profile = 'desktop',
  [string]$DshHome = $(if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $HOME '.dsh' }),
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$profileDir = Join-Path $DshHome "profiles\$Profile"
$profilePkg = Join-Path $profileDir 'package.json'
$nodeModules = Join-Path $profileDir 'node_modules'

if (-not (Test-Path -LiteralPath $profilePkg)) {
  throw "找不到 DSH profile 配置：$profilePkg 。请先启动过一次 DSH，或用 -Profile / -DshHome 指定正确位置。"
}

if (-not $IsWindows) { throw '此脚本需要 Windows 目录联接。' }
$plugins = @(@{ Name = 'dsh-fish-tide'; Dir = $root })
foreach ($file in 'index.js','client.js','package.json','cordis.patch.yml','lib','views','assets') {
  if (-not (Test-Path -LiteralPath (Join-Path $root $file))) { throw "插件目录不完整，缺少 $file" }
}
if ((Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).name -ne 'dsh-fish-tide') { throw '插件名不匹配。' }

$raw = Get-Content -LiteralPath $profilePkg -Raw -Encoding UTF8
$pkg = $raw | ConvertFrom-Json -AsHashtable
if ($null -eq $pkg) { $pkg = @{} }
if (-not $pkg.Contains('dependencies') -or $null -eq $pkg['dependencies']) { $pkg['dependencies'] = [ordered]@{} }
if (-not $pkg.Contains('dsh') -or $null -eq $pkg['dsh']) { $pkg['dsh'] = [ordered]@{} }
if (-not $pkg['dsh'].Contains('profile') -or $null -eq $pkg['dsh']['profile']) { $pkg['dsh']['profile'] = [ordered]@{} }
if (-not $pkg['dsh']['profile'].Contains('bundles') -or $null -eq $pkg['dsh']['profile']['bundles']) { $pkg['dsh']['profile']['bundles'] = @() }
$bundles = [System.Collections.ArrayList]@($pkg['dsh']['profile']['bundles'])

$deps = $pkg['dependencies']
if ($deps -isnot [System.Collections.IDictionary]) {
  $h = [ordered]@{}
  foreach ($prop in $deps.PSObject.Properties) { $h[$prop.Name] = $prop.Value }
  $deps = $h
  $pkg['dependencies'] = $deps
}

foreach ($p in $plugins) {
  $item = Get-Item -LiteralPath (Join-Path $nodeModules $p.Name) -Force -ErrorAction SilentlyContinue
  $expected = 'link:' + $p.Dir.Replace('\', '/')
  if ($deps.Contains($p.Name) -and $deps[$p.Name] -ne $expected) {
    throw "已有同名依赖来自其他位置，已保留原配置。请先从原目录卸载 $($p.Name)"
  }
  if ($null -ne $item -and ($item.LinkType -ne 'Junction' -or $item.Target -ne $p.Dir)) {
    throw "同名目录不属于当前副本，已保留原目录 $($item.FullName)"
  }
}
$actionText = if ($Uninstall) { '卸载' } else { '安装' }
if ($PSCmdlet.ShouldProcess($profilePkg, "$actionText 潮汐 到 profile '$Profile'")) {
  if (-not $Uninstall) { [void](New-Item -ItemType Directory -Path $nodeModules -Force) }
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fffffff'
  $backup = "$profilePkg.fish-backup-$stamp"
  Copy-Item -LiteralPath $profilePkg -Destination $backup -Force
  Write-Host "已备份：$backup"

  foreach ($p in $plugins) {
    $linkPath = (($p.Dir -replace '\\', '/'))
    if ($Uninstall) {
      if ($deps.Contains($p.Name)) { $deps.Remove($p.Name) }
      while ($bundles.Contains($p.Name)) { [void]$bundles.Remove($p.Name) }
      $junction = Join-Path $nodeModules $p.Name
      if (Test-Path -LiteralPath $junction) {
        $item = Get-Item -LiteralPath $junction -Force
        if ($item.LinkType) { [void](Remove-Item -LiteralPath $junction -Force) ; Write-Host "已移除联接：$junction" }
        else { Write-Warning "跳过非联接目录（请手动确认）：$junction" }
      }
      Write-Host "已移除：$($p.Name)"
    } else {
      $deps[$p.Name] = "link:$linkPath"
      if (-not $bundles.Contains($p.Name)) { [void]$bundles.Add($p.Name) }
      if (Test-Path -LiteralPath $nodeModules) {
        $junction = Join-Path $nodeModules $p.Name
        if (-not (Test-Path -LiteralPath $junction)) {
          try { [void](New-Item -ItemType Junction -Path $junction -Target $p.Dir -ErrorAction Stop) ; Write-Host "已建立联接：$junction -> $($p.Dir)" }
          catch { throw "未能建立 node_modules 联接：$($_.Exception.Message)" }
        }
      }
      Write-Host "已登记：$($p.Name) -> $linkPath"
    }
  }

  $pkg['dsh']['profile']['bundles'] = @($bundles)
  $out = $pkg | ConvertTo-Json -Depth 100 -WarningAction Stop
  $tempFile = $profilePkg + '.fish-' + [guid]::NewGuid().ToString('N')
  [System.IO.File]::WriteAllText($tempFile,$out + [Environment]::NewLine,[System.Text.UTF8Encoding]::new($false))
  [System.IO.File]::Move($tempFile,$profilePkg,$true)
  Write-Host ""
  if ($Uninstall) { Write-Host "已卸载。重启 DSH 后生效；插件目录与数据仍保留。" }
  else {
    Write-Host "已写入 $profilePkg"
    Write-Host "下一步：1) 重启 DSH（桌面端退出重开 / Web 端重启 dsh web）"
    Write-Host "        2) 在目标会话中发送 /tide_bind 绑定当前对话"
    Write-Host "        3) 打开「设置 → 潮汐」按需开启分析或工具权限"
  }
}
