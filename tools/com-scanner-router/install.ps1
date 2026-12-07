param(
  [string]$ScannerPort = "",
  [string]$VirtualOutPort = "COM10",
  [string]$OneCPort = "COM11",
  [int]$BaudRate = 9600,
  [switch]$NoStart,
  [switch]$NonInteractive
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$sourceFile = Join-Path $scriptDir "AggregatorComScannerRouter.cs"
$installDir = Join-Path $env:LOCALAPPDATA "AggregatorComScannerRouter"
$exePath = Join-Path $installDir "AggregatorComScannerRouter.exe"
$configPath = Join-Path $installDir "config.json"
$runKeyPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
$runValueName = "AggregatorComScannerRouter"

Write-Host "=== Установка автоматического COM-роутера сканера (Агрегатор + 1С) ===" -ForegroundColor Cyan

# 1. Stop previous running instance if any
$existing = Get-Process -Name "AggregatorComScannerRouter" -ErrorAction SilentlyContinue
if ($existing) {
  Write-Host "Останавливаю предыдущий экземпляр роутера..."
  $existing | Stop-Process -Force
  Start-Sleep -Milliseconds 400
}

# 2. Discover COM ports
$allPorts = @(Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -match '\((COM\d+)\)' } |
  ForEach-Object {
    [PSCustomObject]@{
      Port = $Matches[1]
      Name = $_.Name
      DeviceID = $_.DeviceID
      IsVirtual = ($_.Name -match 'SerialLoom|com0com|Virtual|USBIP' -or $_.DeviceID -match 'USBIP|COM0COM')
    }
  } | Sort-Object { [int]($_.Port -replace 'COM', '') })

Write-Host ""
Write-Host "Найденные COM-порты на этом ПК:" -ForegroundColor Yellow
if ($allPorts.Count -eq 0) {
  Write-Host "  (не найдено ни одного COM-порта)" -ForegroundColor Red
} else {
  foreach ($p in $allPorts) {
    $tag = if ($p.IsVirtual) { "[виртуальный]" } else { "[физический]" }
    Write-Host ("  {0,-6} {1,-14} {2}" -f $p.Port, $tag, $p.Name)
  }
}

$physicalPorts = @($allPorts | Where-Object { -not $_.IsVirtual })
$virtualPorts = @($allPorts | Where-Object { $_.IsVirtual })

# Offer to download & launch SerialLoom installer if no virtual COM pair exists yet
$serialLoomInstalled = (Test-Path "$env:LOCALAPPDATA\Programs\SerialLoom\SerialLoom.exe") -or
  (Test-Path "$env:ProgramFiles\SerialLoom\SerialLoom.exe")
if ($virtualPorts.Count -lt 2 -and -not $serialLoomInstalled -and -not $NonInteractive) {
  Write-Host ""
  Write-Host "Виртуальная пара COM-портов пока не найдена (нужна для одновременной работы 1С и Агрегатора)." -ForegroundColor Yellow
  $dl = Read-Host "Скачать и запустить установщик SerialLoom (подписанный драйвер для Windows 10/11)? [Y/n]"
  if ([string]::IsNullOrWhiteSpace($dl) -or $dl -match '^[yYдД]') {
    $installerUrl = "https://github.com/RahulP5/SerialLoom/releases/download/v0.5.0/SerialLoom_0.5.0_x64-setup.exe"
    $installerPath = Join-Path $env:TEMP "SerialLoom_0.5.0_x64-setup.exe"
    Write-Host "Скачиваю SerialLoom..."
    Invoke-WebRequest -Uri $installerUrl -OutFile $installerPath -UseBasicParsing
    Write-Host "Запускаю установщик SerialLoom (после установки создайте в нём виртуальную пару COM10 <-> COM11)..."
    Start-Process -FilePath $installerPath -Wait
  }
}

# Auto-detect ScannerPort
if (-not $ScannerPort) {
  $defaultScanner = if ($physicalPorts.Count -ge 1) { $physicalPorts[0].Port } else { "COM3" }
  if ($NonInteractive) {
    $ScannerPort = $defaultScanner
  } else {
    $entered = Read-Host "`nУкажите COM-порт физического сканера [$defaultScanner]"
    $ScannerPort = if ([string]::IsNullOrWhiteSpace($entered)) { $defaultScanner } else { $entered.Trim().ToUpper() }
  }
} else {
  $ScannerPort = $ScannerPort.Trim().ToUpper()
}

# Auto-detect virtual COM pair if already present and defaults not overridden
if (-not $PSBoundParameters.ContainsKey("VirtualOutPort") -and -not $PSBoundParameters.ContainsKey("OneCPort")) {
  if ($virtualPorts.Count -ge 2) {
    $VirtualOutPort = $virtualPorts[0].Port
    $OneCPort = $virtualPorts[1].Port
  }
  if (-not $NonInteractive) {
    $enteredV = Read-Host "Виртуальный порт для роутера (сторона А пары) [$VirtualOutPort]"
    if (-not [string]::IsNullOrWhiteSpace($enteredV)) { $VirtualOutPort = $enteredV.Trim().ToUpper() }
    $entered1C = Read-Host "Виртуальный порт для 1С (сторона Б пары) [$OneCPort]"
    if (-not [string]::IsNullOrWhiteSpace($entered1C)) { $OneCPort = $entered1C.Trim().ToUpper() }
  }
}

# 3. Locate built-in .NET Framework C# compiler (no SDK required on Windows 10/11)
$cscCandidates = @(
  "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
  "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe"
)
$csc = $cscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $csc) {
  throw "Не найден встроенный компилятор .NET Framework (csc.exe)."
}

New-Item -ItemType Directory -Path $installDir -Force | Out-Null

Write-Host "`nКомпилирую AggregatorComScannerRouter.exe..."
& $csc /nologo /target:winexe /optimize+ "/out:$exePath" `
  /r:System.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll `
  "$sourceFile"
if ($LASTEXITCODE -ne 0) {
  throw "Ошибка компиляции AggregatorComScannerRouter.cs (код $LASTEXITCODE)."
}

# 4. Write config.json
$configObj = [ordered]@{
  scannerPort = $ScannerPort
  virtualOutPort = $VirtualOutPort
  oneCPortLabel = $OneCPort
  baudRate = $BaudRate
  idleFlushMs = 90
  keyDelayMs = 2
  browserProcesses = @("chrome", "msedge", "browser", "opera", "brave", "vivaldi", "firefox")
  browserTitleKeywords = @("Автозапчасти")
}
$configJson = $configObj | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($configPath, $configJson, (New-Object System.Text.UTF8Encoding($false)))

# 5. Register Windows autostart (current user, no admin required)
if (-not (Test-Path $runKeyPath)) {
  New-Item -Path $runKeyPath -Force | Out-Null
}
Set-ItemProperty -Path $runKeyPath -Name $runValueName -Value "`"$exePath`""

Write-Host "Установлено в: $installDir" -ForegroundColor Green
Write-Host "Автозапуск Windows: включён ($runValueName)" -ForegroundColor Green

# 6. Launch router
if (-not $NoStart) {
  Start-Process -FilePath $exePath -WorkingDirectory $installDir
  Write-Host "Роутер запущен в трее (иконка со штрихкодом возле часов)." -ForegroundColor Green
}

Write-Host ""
Write-Host "=== Что нужно сделать 1 раз на этом ПК ===" -ForegroundColor Cyan
Write-Host "1. Убедитесь, что в SerialLoom создана виртуальная пара $VirtualOutPort <-> $OneCPort (и включён автозапуск SerialLoom с Windows)."
Write-Host "2. В 1С (Настройки -> Подключаемое оборудование -> Сканеры штрихкода) укажите порт $OneCPort вместо $ScannerPort."
Write-Host "3. Всё! При активном окне браузера с агрегатором скан открывает карточку товара; при активном окне 1С скан уходит в 1С."
