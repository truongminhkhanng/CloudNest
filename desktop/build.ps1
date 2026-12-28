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
& $csc /nologo /target:winexe /utf8output /codepage:65001 "/win32icon:$PSScriptRoot\CloudNest.ico" /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll "/out:$OutDir\CloudNest.exe" "$PSScriptRoot\CloudNest.cs" "$PSScriptRoot\Branches.cs" "$PSScriptRoot\Mounts.cs"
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
    $rc = (Get-Command rc.exe -ErrorAction SilentlyContinue).Source
    if (!$rc) {
        $kits = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots').KitsRoot10
        $rc = Get-ChildItem -LiteralPath (Join-Path $kits 'bin') -Directory |
            Where-Object { $_.Name -match '^\d+(\.\d+){3}$' } |
            Sort-Object { [version]$_.Name } -Descending |
            ForEach-Object { Join-Path $_.FullName 'x64\rc.exe' } |
            Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    }
    if (!$rc) { throw 'Windows SDK resource compiler (rc.exe) is required.' }
    $iconHash = (Get-FileHash -LiteralPath "$PSScriptRoot\CloudNest.ico").Hash
    $resource = Join-Path $metadata.target_directory "cloudnest-icon-$iconHash.res"
    Push-Location $PSScriptRoot
    try {
        & $rc /nologo /fo $resource CloudNest.rc
        if ($LASTEXITCODE) { throw 'Could not compile the Windows icon resource.' }
    } finally { Pop-Location }
    cargo rustc --locked --release -p cloudnest-launcher --features bundle -- -C "link-arg=$resource"
    if ($LASTEXITCODE) { throw 'Không đóng gói được bản Windows.' }
    $metadata = cargo metadata --format-version 1 --no-deps | ConvertFrom-Json
    Copy-Item -LiteralPath (Join-Path $metadata.target_directory 'release/cloudnest-launcher.exe') -Destination (Join-Path $OutDir 'CloudNest-Windows.exe') -Force
} finally { Pop-Location }
