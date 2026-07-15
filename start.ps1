param(
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue

if ($nodeCommand) {
  $node = $nodeCommand.Source
} else {
  $node = Join-Path $env:USERPROFILE ".cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
}

if (-not (Test-Path -LiteralPath $node)) {
  throw "Node.js 20+ was not found. Install Node.js, then run this script again."
}

Set-Location -LiteralPath $PSScriptRoot

if (-not $NoBrowser) {
  Start-Job -ScriptBlock {
    Start-Sleep -Milliseconds 900
    Start-Process "http://127.0.0.1:4173"
  } | Out-Null
}

& $node "server.js"
