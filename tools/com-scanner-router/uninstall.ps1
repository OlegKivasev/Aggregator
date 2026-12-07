$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$installDir = Join-Path $env:LOCALAPPDATA "AggregatorComScannerRouter"
$runKeyPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
$runValueName = "AggregatorComScannerRouter"

$existing = Get-Process -Name "AggregatorComScannerRouter" -ErrorAction SilentlyContinue
if ($existing) {
  $existing | Stop-Process -Force
  Start-Sleep -Milliseconds 400
  Write-Host "Роутер остановлен."
}

if (Test-Path $runKeyPath) {
  Remove-ItemProperty -Path $runKeyPath -Name $runValueName -ErrorAction SilentlyContinue
  Write-Host "Автозапуск удалён."
}

if (Test-Path $installDir) {
  Remove-Item -LiteralPath $installDir -Recurse -Force
  Write-Host "Папка $installDir удалена."
}

Write-Host "Готово. При необходимости верните в 1С исходный COM-порт сканера." -ForegroundColor Green
