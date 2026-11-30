$ErrorActionPreference = "Stop"
$base = "http://localhost:3411"
$headers = @{ "x-workspace-id" = "smoke" }

$resume = @"
Jordan Ellis
Staff Software Engineer - Payments Infrastructure
jordan.ellis@example.com | (415) 555-0142 | San Francisco, CA

PROFESSIONAL SUMMARY
Staff engineer with 11 years building payments systems.

EXPERIENCE

Staff Software Engineer - Northwind Payments, San Francisco, CA
Mar 2021 - Present
- Led migration of the ledger service to event-sourced microservices, cutting p99 latency from 840ms to 210ms.
- Responsible for the payments platform roadmap across three squads.

EDUCATION
Bachelor of Science in Computer Science
University of Washington, 2014

TECHNICAL SKILLS
TypeScript, Kafka, PostgreSQL, Event Sourcing
"@

$ingest = Invoke-RestMethod -Uri "$base/api/ingest" -Method Post -Headers $headers -ContentType "application/json" -Body (@{ text = $resume } | ConvertTo-Json)
Write-Output "INGEST ok=$($ingest.ok) roles=$($ingest.profile.roles.Count) questions=$($ingest.questions.Count) version=$($ingest.profile.version)"

$q = $ingest.questions[0]
$ans = Invoke-RestMethod -Uri "$base/api/interview" -Method Post -Headers $headers -ContentType "application/json" -Body (@{ answers = @(@{ questionId = $q.id; targetId = $q.targetId; answer = "Owned roadmap for 3 squads and 9 engineers."; facts = @{} }) } | ConvertTo-Json -Depth 6)
Write-Output "INTERVIEW ok=$($ans.ok) version=$($ans.profile.version) remaining=$($ans.questions.Count)"

$jd = @"
Senior Staff Engineer, Payments Platform
Meridian Financial - Remote (US)

What you'll do
- Architect and scale event-driven ledger services
- Lead technical design reviews across 4+ teams

Requirements
- 10+ years of software engineering experience
- Deep experience with distributed systems and event sourcing
- Strong PostgreSQL and Kafka background
- Rust experience strongly preferred

Nice to have
- Open source contributions
"@
$job = Invoke-RestMethod -Uri "$base/api/job" -Method Post -Headers $headers -ContentType "application/json" -Body (@{ text = $jd } | ConvertTo-Json)
Write-Output "JOB ok=$($job.ok) title='$($job.job.title)' company='$($job.job.company)' model=$($job.job.workModel) must=$($job.job.mustHaves.Count) fit=$($job.coverage.fitScore)"

$crit = Invoke-RestMethod -Uri "$base/api/critique" -Method Post -Headers $headers
Write-Output "CRITIQUE ok=$($crit.ok) overall=$($crit.critique.scores.overall) findings=$($crit.critique.findings.Count)"

$tail = Invoke-RestMethod -Uri "$base/api/tailor" -Method Post -Headers $headers -ContentType "application/json" -Body (@{ targetLength = "one_page"; layout = "chronological" } | ConvertTo-Json)
Write-Output "TAILOR ok=$($tail.ok) roles=$($tail.resume.roles.Count) gaps=$($tail.resume.gaps.Count) dropped=$($tail.dropped.Count) prov=$($tail.provenanceMap.Count) pages=$($tail.lint.pageEstimate)"
Write-Output "GAPS: $($tail.resume.gaps | ForEach-Object { $_.requirement })"
Write-Output "SUMMARY: $($tail.resume.summary.text)"

foreach ($fmt in @("md","txt","docx","pdf")) {
  $out = "$env:TEMP\smoke.$fmt"
  Invoke-WebRequest -UseBasicParsing -Uri "$base/api/export?format=$fmt" -Headers @{ "x-workspace-id" = "smoke" } -OutFile $out
  $len = (Get-Item $out).Length
  $head = [System.IO.File]::ReadAllBytes($out)[0..4] -join ","
  Write-Output "EXPORT $fmt bytes=$len head=$head"
}



