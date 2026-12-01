param([string]$Repo, [string]$Fallback)

# The port Resume Builder is actually on.
#
# The preferred port lives in .env (or the fallback below), but a run that had to take another
# port would leave the shortcuts pointing at nothing. So the app's own record is consulted
# first, and it is trusted only when that port answers /api/health as "resume-builder".
#
# That identity check is what makes these launchers safe on a machine running other local apps:
# port 4312 sitting next to AI Media Tool (4310) and Vision Studio (4311), a shortcut can never
# open — or stop — the wrong app.
$record = Join-Path $Repo 'data\runtime-port.json'
if (Test-Path $record) {
  try {
    $entry = Get-Content -Raw $record | ConvertFrom-Json
    if ($entry.port) {
      try {
        $health = Invoke-RestMethod "http://127.0.0.1:$($entry.port)/api/health" -TimeoutSec 2
        if ($health.app -eq 'resume-builder') { Write-Output $entry.port; exit 0 }
      } catch { }
    }
  } catch { }
}
Write-Output $Fallback
