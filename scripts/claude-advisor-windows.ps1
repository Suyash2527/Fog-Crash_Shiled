# Sets up the Claude Code "advisor" strategy on this Windows PC (same as on the Mac):
#   model = sonnet, advisorModel = opus in %USERPROFILE%\.claude\settings.json (other keys kept)
#   %USERPROFILE%\.claude\agents\explore.md, a fast read-only search agent on haiku
# Run:  powershell -ExecutionPolicy Bypass -File scripts\claude-advisor-windows.ps1
# Then restart Claude Code.
$ErrorActionPreference = 'Stop'
$ClaudeDir = Join-Path $env:USERPROFILE '.claude'
$Settings = Join-Path $ClaudeDir 'settings.json'
$Agents = Join-Path $ClaudeDir 'agents'
$Utf8 = New-Object System.Text.UTF8Encoding($false)   # no BOM; Claude Code reads plain UTF-8
New-Item -ItemType Directory -Force -Path $ClaudeDir, $Agents | Out-Null

# 1. settings.json: set two keys, keep everything else
$obj = [pscustomobject]@{}
if (Test-Path $Settings) {
  Copy-Item $Settings "$Settings.bak" -Force
  $raw = [IO.File]::ReadAllText($Settings)
  if ($raw.Trim()) { $obj = $raw | ConvertFrom-Json }
}
foreach ($kv in @(@('model', 'sonnet'), @('advisorModel', 'opus'))) {
  if ($obj.PSObject.Properties.Name -contains $kv[0]) { $obj.($kv[0]) = $kv[1] }
  else { $obj | Add-Member -NotePropertyName $kv[0] -NotePropertyValue $kv[1] }
}
[IO.File]::WriteAllText($Settings, ($obj | ConvertTo-Json -Depth 32), $Utf8)

# 2. agents\explore.md
$explore = @'
---
name: Explore
description: Fast read-only search agent. Use it to find files, search code and read web pages before making changes.
tools: Read, Glob, Grep, WebFetch, WebSearch
model: haiku
---

You search and read. You never edit files. Answer with the file paths, line numbers and short excerpts that matter, and keep it brief.
'@
[IO.File]::WriteAllText((Join-Path $Agents 'explore.md'), ($explore -replace "`r`n", "`n") + "`n", $Utf8)

Write-Host "`n--- $Settings ---" -ForegroundColor Cyan
Get-Content $Settings
Write-Host "`n--- $(Join-Path $Agents 'explore.md') ---" -ForegroundColor Cyan
Get-Content (Join-Path $Agents 'explore.md')
Write-Host "`nDone. Restart Claude Code to pick this up." -ForegroundColor Green
if (Test-Path "$Settings.bak") { Write-Host "Your previous settings are saved as $Settings.bak" }
