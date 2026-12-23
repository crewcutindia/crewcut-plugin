$ErrorActionPreference = 'Stop'

$scriptPath = Join-Path $PSScriptRoot 'CrewCut.py'
$targetRoot = Join-Path $env:PROGRAMDATA 'Blackmagic Design\DaVinci Resolve\Support\Workflow Integration Plugins'
$targetPath = Join-Path $targetRoot 'CrewCut.py'

if (-not (Test-Path -LiteralPath $scriptPath)) {
  throw "CrewCut.py was not found beside this installer: $scriptPath"
}

New-Item -ItemType Directory -Path $targetRoot -Force | Out-Null
Copy-Item -LiteralPath $scriptPath -Destination $targetPath -Force
Write-Host "Installed CrewCut Resolve workflow script to $targetPath"
Write-Host 'Restart DaVinci Resolve Studio, then open Workspace > Workflow Integrations > CrewCut.'
