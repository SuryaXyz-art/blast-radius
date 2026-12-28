# Builds the contracts and tests them. On some Intel 13th/14th-generation PCs the Rust compiler crashes at random;
# -EfficiencyCores keeps the build on processors 16-31, which avoids that.
param([switch]$EfficiencyCores)
$ErrorActionPreference = 'Stop'
# A freshly installed Stellar CLI is not on the path of terminals that were already open.
$env:Path += ";$([Environment]::GetEnvironmentVariable('Path', 'Machine'));$([Environment]::GetEnvironmentVariable('Path', 'User'))"
if ($EfficiencyCores) {
  (Get-Process -Id $PID).ProcessorAffinity = [IntPtr]([int64]4294901760)
  $env:CARGO_BUILD_JOBS = '8'
}
Set-Location "$PSScriptRoot\..\contracts"
$target = 'wasm32v1-none'
$out = "$PSScriptRoot\..\contracts\wasm"
New-Item -ItemType Directory -Force $out | Out-Null
function Invoke-Step([string]$exe, [string[]]$arguments) {
  & $exe @arguments
  if ($LASTEXITCODE -ne 0) { throw "$exe $arguments failed" }
}
Invoke-Step stellar @('contract', 'build', '--out-dir', $out)
foreach ($version in 'v2-good', 'v2-bad') {
  Invoke-Step stellar @('contract', 'build', '--package', 'blast-vault', '--features', $version, '--out-dir', "$out\$version")
  Move-Item -Force "$out\$version\blast_vault.wasm" "$out\blast_vault_$($version.Replace('-', '_')).wasm"
  Remove-Item "$out\$version"
}
# After the build, because some tests run the finished files.
Invoke-Step cargo @('test', '--quiet')
Get-ChildItem $out -Filter *.wasm | Select-Object Name, Length
