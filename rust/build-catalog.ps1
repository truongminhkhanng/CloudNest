$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    cargo build --locked --release --target wasm32-unknown-unknown -p cloudnest-catalog
    if ($LASTEXITCODE) { throw 'Cargo build failed.' }
    $metadata = cargo metadata --format-version 1 --no-deps | ConvertFrom-Json
    $wasm = Join-Path $metadata.target_directory 'wasm32-unknown-unknown/release/cloudnest_catalog.wasm'
    Copy-Item -Force -LiteralPath $wasm -Destination 'windows/cloudnest_catalog.wasm'
} finally { Pop-Location }
