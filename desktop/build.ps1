param([string]$OutDir = (Join-Path $PSScriptRoot '..\dist\windows'))
$ErrorActionPreference='Stop'
$OutDir=[IO.Path]::GetFullPath($OutDir)
& (Join-Path $PSScriptRoot '..\rust\build-catalog.ps1')
New-Item -ItemType Directory -Force $OutDir | Out-Null
Push-Location (Join-Path $PSScriptRoot '..\windows')
try {
  $env:CGO_ENABLED='0'
  go build -trimpath -o (Join-Path $OutDir 'cloudnest-engine.exe') .
  if ($LASTEXITCODE) { throw 'Không build được engine.' }
} finally {Pop-Location}
$csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc /nologo /target:winexe /utf8output /codepage:65001 /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll "/out:$OutDir\CloudNest.exe" "$PSScriptRoot\CloudNest.cs" "$PSScriptRoot\Branches.cs"
if ($LASTEXITCODE) { throw 'Không build được giao diện.' }
Copy-Item -Force "$PSScriptRoot\..\windows\LICENSE-cgofuse.txt" $OutDir

Push-Location (Join-Path $PSScriptRoot '..')
try {
    cargo build --locked --release -p cloudnest-catalog
    if ($LASTEXITCODE) { throw 'Không dựng được thư viện Rust cho Windows.' }
    $metadata = cargo metadata --format-version 1 --no-deps | ConvertFrom-Json
    Copy-Item -LiteralPath (Join-Path $metadata.target_directory 'release/cloudnest_catalog.dll') -Destination $OutDir -Force
    $env:CLOUDNEST_PAYLOAD_DIR = $OutDir
    $names = 'CloudNest.exe', 'cloudnest-engine.exe', 'LICENSE-cgofuse.txt', 'cloudnest_catalog.dll'
    $hashes = foreach ($name in $names) {
        (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $OutDir $name)).Hash
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $id = $sha.ComputeHash([Text.Encoding]::ASCII.GetBytes(($hashes -join '')))
        $env:CLOUDNEST_BUNDLE_ID = [BitConverter]::ToString($id).Replace('-', '').ToLowerInvariant()
    } finally { $sha.Dispose() }
    cargo build --locked --release -p cloudnest-launcher --features bundle
    if ($LASTEXITCODE) { throw 'Không đóng gói được bản Windows.' }
    $metadata = cargo metadata --format-version 1 --no-deps | ConvertFrom-Json
    Copy-Item -LiteralPath (Join-Path $metadata.target_directory 'release/cloudnest-launcher.exe') -Destination (Join-Path $OutDir 'CloudNest-Windows.exe') -Force
} finally { Pop-Location }
