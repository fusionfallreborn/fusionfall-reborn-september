param(
  [int]$Port = 8788
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$ServerScript = Join-Path $RepoRoot "editors\studio-server.py"

Write-Host "Starting FusionFall Reborn Local Content Studio at http://127.0.0.1:${Port}/"
python -B $ServerScript --host 127.0.0.1 --port $Port
