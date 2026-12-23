param(
  [string]$ZxpSignCmdPath = 'ZXPSignCmd',
  [string]$CertPath = '',
  [string]$CertPassword = '',
  [switch]$SelfSigned
)

$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$DistDir = Join-Path $RepoRoot 'dist'
$StagingDir = Join-Path ([System.IO.Path]::GetTempPath()) ('crewcut-zxp-staging-' + [Guid]::NewGuid().ToString('N'))
$OutZxp = Join-Path $DistDir 'crewcut-nle-plugin.zxp'
$OutDevZxp = Join-Path $DistDir 'crewcut-nle-plugin-dev-self-signed.zxp'
$GeneratedCertPath = $null

New-Item -ItemType Directory -Path $StagingDir -Force | Out-Null

try {
  foreach ($rel in @('CSXS', 'client', 'host', 'node_modules', 'package.json')) {
    $src = Join-Path $RepoRoot $rel
    if (Test-Path $src) {
      Copy-Item $src (Join-Path $StagingDir $rel) -Recurse -Force
    }
  }

  Write-Host 'Staged clean release bundle in a temporary folder.'

  $zxpCmd = Get-Command $ZxpSignCmdPath -ErrorAction SilentlyContinue
  if (-not $zxpCmd) {
    throw 'ZXPSignCmd was not found. No installable package was created. Install the signing tool and rerun with a distribution certificate.'
  }

  if ($SelfSigned -and $CertPath) {
    throw 'SelfSigned cannot be combined with a distribution certificate path.'
  }

  if ($SelfSigned) {
    $GeneratedCertPath = Join-Path ([System.IO.Path]::GetTempPath()) ('crewcut-dev-cert-' + [Guid]::NewGuid().ToString('N') + '.p12')
    $CertPath = $GeneratedCertPath
    if (-not $CertPassword) {
      $CertPassword = 'crewcut-dev-cert'
    }
    Push-Location -LiteralPath $StagingDir
    try {
      & $zxpCmd.Source -selfSignedCert 'IN' 'CrewCut' 'CrewCut' 'CrewCut' $CertPassword $CertPath
    } finally {
      Pop-Location
    }
    if ($LASTEXITCODE -ne 0) {
      throw "ZXPSignCmd -selfSignedCert failed with exit code $LASTEXITCODE"
    }
    $OutZxp = $OutDevZxp
  } elseif (-not $CertPath) {
    throw 'Specify -CertPath and -CertPassword, or pass -SelfSigned to generate a development certificate.'
  } elseif (-not (Test-Path $CertPath)) {
    throw "Signing certificate was not found: $CertPath"
  } elseif (-not $CertPassword) {
    throw 'CertPassword is required when signing with a distribution certificate.'
  }

  if (Test-Path -LiteralPath $OutZxp) {
    throw "Output already exists; move it aside before building again: $OutZxp"
  }

  Push-Location -LiteralPath $StagingDir
  try {
    & $zxpCmd.Source -sign $StagingDir $OutZxp $CertPath $CertPassword
  } finally {
    Pop-Location
  }
  if ($LASTEXITCODE -ne 0) {
    throw "ZXPSignCmd -sign failed with exit code $LASTEXITCODE"
  }

  Write-Host "Signed ZXP created: $OutZxp"
} finally {
  if (Test-Path $StagingDir) {
    Remove-Item -LiteralPath $StagingDir -Recurse -Force
  }
  if ($GeneratedCertPath -and (Test-Path $GeneratedCertPath)) {
    Remove-Item -LiteralPath $GeneratedCertPath -Force
  }
}
