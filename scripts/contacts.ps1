<#
.SYNOPSIS
  Read or update the local contact vault without launching the app or calling a model.

.DESCRIPTION
  The vault is one JSON file holding the details used for a generated resume's header and
  stripped before anything is sent to a model. This script edits that file directly, which
  is faster than the settings UI for a small change and requires no running server.

  The default location matches the app. Set RESUME_INTEL_CONTACTS_PATH to use another file
  (the app honours the same variable).

.EXAMPLES
  # Show what is stored
  powershell -ExecutionPolicy Bypass -File scripts/contacts.ps1 -Action show

  # Update two fields and keep the rest
  powershell -ExecutionPolicy Bypass -File scripts/contacts.ps1 -Action set -Email me@example.com -Phone "(415) 555-0142"

  # Show exactly what a model would receive for the stored values
  powershell -ExecutionPolicy Bypass -File scripts/contacts.ps1 -Action preview

  # Remove everything
  powershell -ExecutionPolicy Bypass -File scripts/contacts.ps1 -Action clear
#>
[CmdletBinding()]
param(
  [ValidateSet("show", "set", "preview", "clear", "path")]
  [string]$Action = "show",

  [string]$FullName,
  [string]$Email,
  [string]$Phone,
  [string]$Mobile,
  [string]$Address,
  [string]$City,
  [string]$Region,
  [string]$PostalCode,
  [string]$Country,
  [string[]]$Links
)

$ErrorActionPreference = "Stop"

function Get-VaultPath {
  if ($env:RESUME_INTEL_CONTACTS_PATH) { return $env:RESUME_INTEL_CONTACTS_PATH }
  $base = $env:APPDATA
  if (-not $base) { $base = Join-Path $HOME ".local/share" }
  return Join-Path $base "ResumeIntelligence/contacts.json"
}

$path = Get-VaultPath

function Read-Vault {
  if (-not (Test-Path $path)) { return [ordered]@{} }
  try {
    $raw = Get-Content -Path $path -Raw
    if ([string]::IsNullOrWhiteSpace($raw)) { return [ordered]@{} }
    $obj = $raw | ConvertFrom-Json
    $map = [ordered]@{}
    foreach ($prop in $obj.PSObject.Properties) { $map[$prop.Name] = $prop.Value }
    return $map
  } catch {
    Write-Warning "Could not parse $path; treating it as empty. ($($_.Exception.Message))"
    return [ordered]@{}
  }
}

function Write-Vault($map) {
  $dir = Split-Path -Parent $path
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $map["updatedAt"] = (Get-Date).ToUniversalTime().ToString("o")
  $tmp = "$path.tmp"
  ($map | ConvertTo-Json -Depth 5) | Set-Content -Path $tmp -Encoding utf8
  Move-Item -Force -Path $tmp -Destination $path
  # Personal data: restrict to the current user.
  try {
    $acl = Get-Acl $path
    $acl.SetAccessRuleProtection($true, $false)
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
      [System.Security.Principal.WindowsIdentity]::GetCurrent().Name, "FullControl", "Allow")
    $acl.AddAccessRule($rule)
    Set-Acl -Path $path -AclObject $acl
  } catch {
    Write-Warning "Saved, but could not tighten file permissions."
  }
}

function Show-Vault($map) {
  $fields = @("fullName", "email", "phone", "mobile", "address", "city", "region", "postalCode", "country")
  foreach ($field in $fields) {
    $value = $map[$field]
    if ([string]::IsNullOrWhiteSpace($value)) { $value = "(not set)" }
    Write-Output ("{0,-12} {1}" -f $field, $value)
  }
  $links = $map["links"]
  $linkText = if ($links) { ($links -join ", ") } else { "(not set)" }
  Write-Output ("{0,-12} {1}" -f "links", $linkText)
  Write-Output ("{0,-12} {1}" -f "updatedAt", $map["updatedAt"])
}

switch ($Action) {
  "path" {
    Write-Output $path
    break
  }
  "show" {
    $map = Read-Vault
    if ($map.Count -eq 0) {
      Write-Output "No contact vault at $path yet."
    } else {
      Show-Vault $map
    }
    Write-Output ""
    Write-Output "File: $path"
    break
  }
  "set" {
    $map = Read-Vault
    $pairs = @{
      fullName   = $FullName
      email      = $Email
      phone      = $Phone
      mobile     = $Mobile
      address    = $Address
      city       = $City
      region     = $Region
      postalCode = $PostalCode
      country    = $Country
    }
    $changed = @()
    foreach ($key in $pairs.Keys) {
      if ($null -ne $pairs[$key] -and $pairs[$key] -ne "") {
        $map[$key] = $pairs[$key]
        $changed += $key
      }
    }
    if ($PSBoundParameters.ContainsKey("Links")) {
      $map["links"] = @($Links | Where-Object { $_ })
      $changed += "links"
    }
    if ($changed.Count -eq 0) {
      Write-Warning "Nothing to change. Pass at least one of -FullName, -Email, -Phone, -Mobile, -Address, -City, -Region, -PostalCode, -Country, -Links."
      exit 1
    }
    Write-Vault $map
    Write-Output "Updated: $($changed -join ', ')"
    Write-Output "File: $path"
    break
  }
  "preview" {
    $map = Read-Vault
    $lines = @()
    foreach ($field in @("fullName", "email", "phone", "mobile")) {
      if ($map[$field]) { $lines += $map[$field] }
    }
    $addr = @($map["address"], $map["city"], $map["region"], $map["postalCode"], $map["country"]) |
      Where-Object { $_ }
    if ($addr.Count -gt 0) { $lines += ($addr -join ", ") }
    foreach ($link in @($map["links"])) { if ($link) { $lines += $link } }

    if ($lines.Count -eq 0) {
      Write-Output "The vault is empty, so nothing would be matched by literal replacement."
      Write-Output "Pattern detection still removes emails, phone-shaped numbers and street addresses."
      break
    }

    # Same token shapes the app uses, in ASCII so a Windows console cannot mangle them.
    $token = 0
    $out = foreach ($line in $lines) {
      $token++
      switch -Regex ($line) {
        "^[^@\s]+@[^@\s]+$" { "[EMAIL$token]"; break }
        "^\+?[\d\s().-]{7,}$" { "[PHONE$token]"; break }
        "(Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Boulevard|Blvd|Court|Ct|Way)\b|\d{5}" { "[ADDRESS$token]"; break }
        default { "[NAME$token]" }
      }
    }
    Write-Output "A model would receive:"
    $out | ForEach-Object { Write-Output "  $_" }
    Write-Output ""
    Write-Output "Values never leave this machine from the vault itself; they are removed before any request."
    break
  }
  "clear" {
    if (Test-Path $path) {
      Remove-Item -Path $path -Force
      Write-Output "Removed $path"
    } else {
      Write-Output "Nothing to remove at $path"
    }
    break
  }
}
