# Publishes a new version of Isle: sets the version, builds Isle-Setup.exe, commits, tags,
# pushes and creates a GitHub release with the setup attached. Installed copies of Isle find
# the release (Settings > App > Updates, or automatically) and update themselves.
#   powershell -ExecutionPolicy Bypass -File tools\release.ps1 -Version 1.2.0 -Notes "What changed"
#   (or -NotesFile notes.md for longer notes)
param(
    [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
    [string]$Notes = '',
    [string]$NotesFile = '',   # release notes from a file (Markdown); wins over -Notes
    [switch]$NoWinget,  # don't send this version to winget
    [string]$Trailer = ''   # a line for the end of the commit message (e.g. Co-Authored-By: ...)
)
$ErrorActionPreference = 'Stop'
$src = Split-Path $PSScriptRoot -Parent
Set-Location $src

# Runs git / gh. Their warnings go to stderr, which PowerShell 5 can turn into a stopping error
# ("LF will be replaced by CRLF..."), so only the exit code decides whether it failed.
function Invoke-Tool([string]$Exe, [string[]]$ToolArgs) {
    $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try { & $Exe @ToolArgs 2>&1 | ForEach-Object { "$_" } | Out-Host; $code = $LASTEXITCODE }
    finally { $ErrorActionPreference = $old }
    if ($code) { throw "$Exe $($ToolArgs[0]) failed (exit $code)" }
}

if ($NotesFile) {
    if (-not (Test-Path $NotesFile)) { throw "Notes file not found: $NotesFile" }
    $Notes = [IO.File]::ReadAllText((Resolve-Path $NotesFile))
}

$current = (Get-Content package.json -Raw | ConvertFrom-Json).version
$newer = [version]$Version -gt [version]$current
if (-not $newer) { throw "Version $Version must be newer than $current" }
if (git tag --list "v$Version") { throw "Tag v$Version already exists" }

# 1. Version number (package.json is what Isle reports as its version)
$pkg = [IO.File]::ReadAllText((Join-Path $src 'package.json'))
$verRe = [regex]'"version"\s*:\s*"[^"]*"'   # (an instance: its Replace takes a count)
$pkg = $verRe.Replace($pkg, "`"version`": `"$Version`"", 1)
[IO.File]::WriteAllText((Join-Path $src 'package.json'), $pkg, (New-Object Text.UTF8Encoding $false))
# package-lock.json repeats it (top level and the root package)
$lockPath = Join-Path $src 'package-lock.json'
if (Test-Path $lockPath) {
    $lock = [IO.File]::ReadAllText($lockPath)
    $lock = $verRe.Replace($lock, "`"version`": `"$Version`"", 2)   # only the first two, not the dependencies'
    [IO.File]::WriteAllText($lockPath, $lock, (New-Object Text.UTF8Encoding $false))
}

# 2. Setup
$dist = Join-Path $src 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null
$setup = Join-Path $dist 'Isle-Setup.exe'
& (Join-Path $PSScriptRoot 'build-setup.ps1') -Out $setup | Out-Host

# 3. Git + GitHub release
Invoke-Tool git @('add', '-A')
# The commit message and the notes go through files: Windows PowerShell 5 doesn't escape
# double quotes in arguments to programs, so text like `drop on "Remove AI info"` would be
# cut into pieces (gh then took "AI" for a file to attach).
$utf8 = New-Object Text.UTF8Encoding $false
$msgFile = Join-Path $env:TEMP "isle-release-msg-$Version.txt"
$msg = "Isle $Version"; if ($Trailer) { $msg += "`n`n$Trailer" }
[IO.File]::WriteAllText($msgFile, $msg + "`n", $utf8)
Invoke-Tool git @('commit', '-F', $msgFile)
Invoke-Tool git @('tag', "v$Version")
Invoke-Tool git @('push', 'origin', 'HEAD', '--tags')
if (-not $Notes) { $Notes = "Isle $Version" }
$notesTmp = Join-Path $env:TEMP "isle-release-notes-$Version.md"
[IO.File]::WriteAllText($notesTmp, $Notes, $utf8)
try { Invoke-Tool gh @('release', 'create', "v$Version", $setup, '--title', "Isle $Version", '--notes-file', $notesTmp) }
catch { throw "The commit and tag are pushed, but the GitHub release failed: $($_.Exception.Message). Run: gh release create v$Version `"$setup`" --title `"Isle $Version`" --notes-file `"$notesTmp`"" }
Remove-Item $msgFile, $notesTmp -ErrorAction SilentlyContinue
"Released Isle $Version"

# 4. winget (Windows Package Manager): a pull request with the new version's manifests
if (-not $NoWinget) { & (Join-Path $PSScriptRoot 'winget-submit.ps1') -Version $Version }
