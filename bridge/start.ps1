$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Установите Node.js 20 или новее.' }
$coursePilotExtensionId = Read-Host 'ID расширения из browser://extensions (32 буквы)'
if ($coursePilotExtensionId -notmatch '^[a-p]{32}$') { throw 'Некорректный ID расширения' }
$env:COURSE_PILOT_EXTENSION_ID = $coursePilotExtensionId
node (Join-Path $PSScriptRoot 'server.mjs')
