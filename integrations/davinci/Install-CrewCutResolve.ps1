$ErrorActionPreference = 'Stop'

$pluginSrc = Join-Path $PSScriptRoot 'in.crewcut.resolve'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$clientSrc = Join-Path $repoRoot 'client'
$nodeModulesSrc = Join-Path $repoRoot 'node_modules'

$targetRoot = Join-Path $env:PROGRAMDATA 'Blackmagic Design\DaVinci Resolve\Support\Workflow Integration Plugins'
$targetDir = Join-Path $targetRoot 'in.crewcut.resolve'
$legacyPy = Join-Path $targetRoot 'CrewCut.py'

$wfiCandidates = @(
  (Join-Path $env:PROGRAMDATA 'Blackmagic Design\DaVinci Resolve\Support\Developer\Workflow Integrations\Examples\SamplePlugin\WorkflowIntegration.node'),
  (Join-Path $env:PROGRAMDATA 'Blackmagic Design\DaVinci Resolve\Support\Developer\Workflow Integrations\Examples\CompatibleSamplePlugin\WorkflowIntegration.node')
)
$wfiNode = $wfiCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1

if (-not (Test-Path -LiteralPath $pluginSrc)) {
  throw "Resolve Electron plugin folder not found: $pluginSrc"
}
if (-not (Test-Path -LiteralPath $clientSrc)) {
  throw "Shared CrewCut client folder not found: $clientSrc"
}
if (-not (Test-Path -LiteralPath $nodeModulesSrc)) {
  throw "node_modules folder not found: $nodeModulesSrc (run npm install first)"
}
if (-not $wfiNode) {
  throw "Blackmagic WorkflowIntegration.node was not found. DaVinci Resolve Studio (with developer samples) is required."
}

New-Item -ItemType Directory -Path $targetRoot -Force | Out-Null

# Remove legacy Python script so Workspace > Workflow Integrations shows only one CrewCut entry.
if (Test-Path -LiteralPath $legacyPy) {
  Remove-Item -LiteralPath $legacyPy -Force
  Write-Host "Removed legacy $legacyPy"
}

if (Test-Path -LiteralPath $targetDir) {
  Remove-Item -LiteralPath $targetDir -Recurse -Force
}

New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $pluginSrc 'manifest.xml') -Destination $targetDir -Force
Copy-Item -LiteralPath (Join-Path $pluginSrc 'package.json') -Destination $targetDir -Force
Copy-Item -LiteralPath (Join-Path $pluginSrc 'main.js') -Destination $targetDir -Force
Copy-Item -LiteralPath (Join-Path $pluginSrc 'preload.js') -Destination $targetDir -Force
Copy-Item -LiteralPath (Join-Path $pluginSrc 'resolveHelpers.js') -Destination $targetDir -Force
Copy-Item -LiteralPath $wfiNode -Destination (Join-Path $targetDir 'WorkflowIntegration.node') -Force
Copy-Item -LiteralPath $clientSrc -Destination (Join-Path $targetDir 'client') -Recurse -Force
Copy-Item -LiteralPath $nodeModulesSrc -Destination (Join-Path $targetDir 'node_modules') -Recurse -Force

Write-Host "Installed CrewCut Resolve Electron plugin to $targetDir"
Write-Host "Using host WorkflowIntegration.node from $wfiNode"
Write-Host 'Restart DaVinci Resolve Studio, then open Workspace > Workflow Integrations > CrewCut.'
