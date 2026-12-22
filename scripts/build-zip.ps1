$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$distDir = Join-Path $repoRoot "dist"
$zipPath = Join-Path $distDir "crewcut-plugin-installer.zip"
$stagingDir = Join-Path $distDir "zip_staging"

if (Test-Path $stagingDir) {
    Remove-Item $stagingDir -Recurse -Force
}
New-Item -ItemType Directory -Path $stagingDir | Out-Null

$items = @("CSXS", "client", "host", "node_modules", ".debug", "package.json", "install.bat", "uninstall.bat")
foreach ($it in $items) {
    $src = Join-Path $repoRoot $it
    if (Test-Path $src) {
        Copy-Item -Path $src -Destination $stagingDir -Recurse -Force
    }
}

if (Test-Path $zipPath) {
    Remove-Item $zipPath -Force
}

Compress-Archive -Path (Join-Path $stagingDir "*") -DestinationPath $zipPath -Force
Remove-Item $stagingDir -Recurse -Force

Write-Output "ZIP created successfully:"
Get-Item $zipPath | Select-Object FullName, Length, LastWriteTime | Format-List
