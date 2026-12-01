<#
.SYNOPSIS
    Install the Resume Builder launchers on the Desktop.

.DESCRIPTION
    Copies the shortcut folder to the Desktop and creates the .lnk shortcuts, which are
    generated rather than committed because they embed absolute paths and so are specific to
    one machine.

    Safe to re-run: it overwrites its own files and touches nothing else.

    The launchers point at C:\repos\resume-builder. If the repo lives elsewhere, pass -Repo.

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-shortcuts.ps1

.EXAMPLE
    ... -Repo "D:\code\resume-builder" -Port 4312
#>
param(
  [string]$Repo = "C:\repos\resume-builder",
  [int]$Port = 4312,
  [string]$Desktop = [Environment]::GetFolderPath("Desktop")
)

$ErrorActionPreference = "Stop"

$source = Join-Path $PSScriptRoot "..\desktop"
if (-not (Test-Path $source)) { throw "The desktop template folder was not found: $source" }

$dest = Join-Path $Desktop "ResumeBuilder"
Write-Host "Installing to $dest"
New-Item -ItemType Directory -Force -Path $dest | Out-Null

# Copy the scripts and assets, then rewrite the two values that vary per machine.
Get-ChildItem $source -File | Where-Object { $_.Extension -ne ".lnk" } | ForEach-Object {
  Copy-Item $_.FullName (Join-Path $dest $_.Name) -Force
}

foreach ($cmd in (Get-ChildItem $dest -Filter *.cmd)) {
  $text = Get-Content $cmd.FullName -Raw
  $text = $text -replace 'set "REPO=C:\\repos\\resume-builder"', "set `"REPO=$Repo`""
  $text = $text -replace 'set "PORT=4312"', "set `"PORT=$Port`""
  Set-Content -Path $cmd.FullName -Value $text -Encoding ASCII -NoNewline
}

# Shortcuts for the four that a person launches directly, plus one on the Desktop itself.
$shell = New-Object -ComObject WScript.Shell
$icon = Join-Path $dest "ResumeBuilder.ico"

$shortcuts = @(
  @{ Name = "1 Launch Resume Builder"; Desc = "Resume Builder" },
  @{ Name = "2 Open Resume Builder";   Desc = "Open Resume Builder in the browser" },
  @{ Name = "3 Stop Resume Builder";   Desc = "Stop Resume Builder" },
  @{ Name = "4 Update Resume Builder"; Desc = "Update Resume Builder to the latest main" }
)

foreach ($s in $shortcuts) {
  $lnk = $shell.CreateShortcut((Join-Path $dest ($s.Name + ".lnk")))
  $lnk.TargetPath = Join-Path $dest ($s.Name + ".cmd")
  $lnk.WorkingDirectory = $Repo
  $lnk.IconLocation = "$icon,0"
  $lnk.Description = $s.Desc
  $lnk.WindowStyle = 1
  $lnk.Save()
}

$top = $shell.CreateShortcut((Join-Path $Desktop "Resume Builder.lnk"))
$top.TargetPath = Join-Path $dest "1 Launch Resume Builder.cmd"
$top.WorkingDirectory = $Repo
$top.IconLocation = "$icon,0"
$top.Description = "Launch Resume Builder"
$top.WindowStyle = 1
$top.Save()

Write-Host ""
Write-Host "Installed:"
Write-Host "  $dest"
Write-Host "  $(Join-Path $Desktop 'Resume Builder.lnk')"
Write-Host ""
Write-Host "Double-click 'Resume Builder' on the Desktop to start it."
Write-Host "The app opens at http://127.0.0.1:$Port"
