$ErrorActionPreference = 'Stop'

$targetRoot = Join-Path $env:PROGRAMDATA 'Blackmagic Design\DaVinci Resolve\Support\Workflow Integration Plugins'
$removed = $false

foreach ($entry in @('in.crewcut.resolve', 'CrewCut.py')) {
  $targetPath = Join-Path $targetRoot $entry
  if (Test-Path -LiteralPath $targetPath) {
    Remove-Item -LiteralPath $targetPath -Recurse -Force
    Write-Host "Removed $targetPath"
    $removed = $true
  }
}

if (-not $removed) {
  Write-Host "CrewCut Resolve plugin was not installed in $targetRoot"
}
