<# ===========================================================================
   Installs one GoldenHour program on this Windows PC the way a person would,
   checks what it leaves behind, opens it, updates it and removes it again.

     powershell -File tests\installer.ps1 -Product desk|admin -Shots out\shots
   ======================================================================== #>
param([Parameter(Mandatory)][ValidateSet('desk','admin')][string]$Product, [string]$Shots = 'out\shots')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$p = node -e "console.log(JSON.stringify(require('./products')[process.argv[1]]))" $Product | ConvertFrom-Json
$setup = Join-Path $root "out\$Product\$($p.setupName)"
$name = $p.productName
$dir = Join-Path $env:LOCALAPPDATA "GoldenHour test\$name"
$exe = Join-Path $dir "$name.exe"
$desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) "$name.lnk"
$start = Join-Path ([Environment]::GetFolderPath('Programs')) "$name.lnk"
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$data = Join-Path $env:APPDATA $name
New-Item -ItemType Directory -Force $Shots | Out-Null
$script:bad = 0
function Check($what, [bool]$ok) { if ($ok) { "  ok   $what" } else { "  FAIL $what"; $script:bad++ } }
function RunValue { (Get-ItemProperty $run -ErrorAction SilentlyContinue).$name }
function Setup([string]$switches) { $q = Start-Process $setup -ArgumentList $switches -PassThru -Wait; $q.ExitCode }
function Shot([string]$file) {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object Drawing.Bitmap $b.Width, $b.Height
  $g = [Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size)
  $bmp.Save((Join-Path (Resolve-Path $Shots) "$Product-$file.png")); $g.Dispose(); $bmp.Dispose()
}

"`n$name - the setup program's pages"
$shell = New-Object -ComObject WScript.Shell
$wizard = Start-Process $setup -PassThru
Start-Sleep 6
for ($i = 1; $i -le 3; $i++) {
  [void]$shell.AppActivate("$name Setup"); Start-Sleep -Milliseconds 700
  Shot "setup-$i"; $shell.SendKeys('{ENTER}'); Start-Sleep 2
}
Get-Process | Where-Object { $_.MainWindowTitle -like "$name Setup*" } | Stop-Process -Force
Start-Sleep 1

"`n$name - install into a chosen folder"
Check 'setup finishes' ((Setup "/S /currentuser /D=$dir") -eq 0)
Check 'the program is in the chosen folder' (Test-Path $exe)
Check 'desktop shortcut' (Test-Path $desktop)
Check 'Start menu entry' (Test-Path $start)
Check 'the shortcut opens the program' ($shell.CreateShortcut($start).TargetPath -eq $exe)
Check "starts with Windows: $($p.startAtLogin)" ([bool](RunValue) -eq $p.startAtLogin)
Check 'listed in Installed apps' (@(Get-ChildItem HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall | Get-ItemProperty | Where-Object DisplayName -eq $name).Count -eq 1)

"`n$name - opens"
Start-Process $exe; Start-Sleep 12
$w = Get-Process | Where-Object { $_.Path -eq $exe -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
Check "a window: $($w.MainWindowTitle)" ($w.MainWindowTitle -like 'GoldenHour*')
Shot 'open'
Start-Process $exe; Start-Sleep 4
Check 'opening it twice shows the same window' (@(Get-Process | Where-Object { $_.Path -eq $exe -and $_.MainWindowHandle -ne 0 }).Count -eq 1)
Get-Process | Where-Object { $_.Path -eq $exe } | Stop-Process -Force; Start-Sleep 2
if ($p.background) {
  Start-Process $exe -ArgumentList '--hidden'; Start-Sleep 8
  $all = @(Get-Process | Where-Object { $_.Path -eq $exe })
  Check 'started by Windows it waits by the clock, with no window' ($all.Count -gt 0 -and @($all | Where-Object { $_.MainWindowHandle -ne 0 }).Count -eq 0)
  $all | Stop-Process -Force; Start-Sleep 2
}
Check 'it keeps its settings for this Windows user' (Test-Path $data)

"`n$name - install again over it (an update)"
Check 'without a desktop shortcut or start-up' ((Setup "/S /currentuser /NODESKTOP /NOSTARTUP") -eq 0)
Check 'same folder' (Test-Path $exe)
Check 'desktop shortcut gone' (-not (Test-Path $desktop))
Check 'no longer starts with Windows' (-not (RunValue))
Check 'the next update remembers' ((Setup '/S /currentuser') -eq 0 -and -not (Test-Path $desktop) -and -not (RunValue) -and (Test-Path $start))
Check 'an update keeps the sign-in and settings' (Test-Path $data)

"`n$name - remove"
$un = Get-ChildItem $dir -Filter 'Uninstall*.exe' | Select-Object -First 1
Start-Process $un.FullName -ArgumentList '/S /currentuser' -Wait
for ($i = 0; $i -lt 30 -and (Test-Path $exe); $i++) { Start-Sleep 1 }
Start-Sleep 2
Check 'the program is gone' (-not (Test-Path $exe))
Check 'shortcuts are gone' (-not (Test-Path $desktop) -and -not (Test-Path $start))
Check 'saved sign-in and settings are gone' (-not (Test-Path $data))
Check 'not listed any more' (@(Get-ChildItem HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall | Get-ItemProperty | Where-Object DisplayName -eq $name).Count -eq 0)

"`n$(if ($script:bad) { "$script:bad FAILED" } else { 'all ok' })"
exit $script:bad
