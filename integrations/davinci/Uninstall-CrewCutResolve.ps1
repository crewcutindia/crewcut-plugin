$ErrorActionPreference = 'Stop'

$targetRoot = Join-Path $env:PROGRAMDATA 'Blackmagic Design\DaVinci Resolve\Support\Workflow Integration Plugins'
$targetPath = Join-Path $targetRoot 'CrewCut.py'

if (Test-Path -LiteralPath $targetPath) {
  Remove-Item -LiteralPath $targetPath -Force
  Write-Host 'Removed the CrewCut Resolve workflow script.'
} else {
  Write-Host 'CrewCut Resolve workflow script is not installed.'
}
