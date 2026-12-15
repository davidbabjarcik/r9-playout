# Vytvorí na ploche odkaz „R9 Playout“, ktorý spustí engine z tohto priečinka.
# Spustenie: powershell -ExecutionPolicy Bypass -File scripts\create-shortcut.ps1
$root = Split-Path -Parent $PSScriptRoot
$electron = Join-Path $root 'node_modules\electron\dist\electron.exe'
$desktop = [Environment]::GetFolderPath('Desktop')
$lnk = Join-Path $desktop 'R9 Playout.lnk'
$sh = New-Object -ComObject WScript.Shell
$s = $sh.CreateShortcut($lnk)
$s.TargetPath = $electron
$s.Arguments = '"' + (Join-Path $root 'apps\engine') + '"'
$s.WorkingDirectory = $root
$s.IconLocation = (Join-Path $root 'resources\icon.ico')
$s.Description = 'Vysielací systém Rádia 9'
$s.Save()
Write-Host "Odkaz vytvorený: $lnk"
