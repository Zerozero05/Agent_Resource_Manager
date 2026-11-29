param(
    [Parameter(Mandatory)][string]$CandidateDirectory,
    [Parameter(Mandatory)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$candidate = (Resolve-Path -LiteralPath $CandidateDirectory).Path
$output = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $output) { throw 'Choose a new preview directory. Existing trials and their data are preserved.' }

function Get-Digest([string]$Path) { (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant() }
$info = Get-Content -Raw -LiteralPath (Join-Path $candidate 'candidate-build-info.json') | ConvertFrom-Json
$manifestPath = Join-Path $candidate 'candidate-runtime-source-manifest.json'
$program = Join-Path $candidate 'agent-resource-manager.exe'
if ($info.buildMode -ne 'release' -or (Get-Digest $program) -ne $info.executableSha256 -or (Get-Digest $manifestPath) -ne $info.runtimeSourceManifestSha256) {
    throw 'The candidate release executable or source manifest differs from its build information.'
}
$manifest = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
foreach ($file in $manifest) {
    if ((Get-Digest (Join-Path $project $file.path)) -ne $file.sha256) { throw "Source input changed: $($file.path)" }
}
$version = (Get-Content -Raw -LiteralPath (Join-Path $project 'package.json') | ConvertFrom-Json).version
if ($version -ne $info.version -or $version -ne [Diagnostics.FileVersionInfo]::GetVersionInfo($program).ProductVersion) { throw 'Candidate versions differ.' }

$inputs = [ordered]@{
    'app/agent-resource-manager.exe' = $program
    'app/THIRD_PARTY_NOTICES.txt' = Join-Path $project 'docs/THIRD_PARTY_NOTICES.txt'
    'USER_GUIDE.md' = Join-Path $project 'docs/USER_GUIDE.md'
}
$inline = [ordered]@{
    # Storage::load interprets "." beside app/ as the standard portable layout.
    # Normal runtime validators reject a literal parent component such as "../data".
    'app/data-directory.txt' = [byte[]]@(0x2e,0x0a)
    '启动试用版.cmd' = [Text.Encoding]::ASCII.GetBytes(('@echo off', 'start "" "%~dp0app\agent-resource-manager.exe" --data-dir "%~dp0data"', '') -join [Environment]::NewLine)
}
[IO.Directory]::CreateDirectory($output) | Out-Null
$zip = Join-Path $output ("Agent_Resource_Manager_v" + $version + '_windows_x64_portable.zip')
$archive = [IO.Compression.ZipFile]::Open($zip, [IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($name in $inputs.Keys) {
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $inputs[$name], $name, [IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
    foreach ($name in $inline.Keys) {
        $stream = $archive.CreateEntry($name).Open()
        try { $stream.Write($inline[$name], 0, $inline[$name].Length) } finally { $stream.Dispose() }
    }
} finally { $archive.Dispose() }

$preview = Join-Path $output 'preview'
[IO.Compression.ZipFile]::ExtractToDirectory($zip, $preview)
$hashes = [ordered]@{}
foreach ($name in $inputs.Keys) {
    $hashes[$name] = Get-Digest (Join-Path $preview $name)
    if ($hashes[$name] -ne (Get-Digest $inputs[$name])) { throw "Extracted file differs: $name" }
}
foreach ($name in $inline.Keys) {
    $path = Join-Path $preview $name
    if ([Convert]::ToHexString([IO.File]::ReadAllBytes($path)) -ne [Convert]::ToHexString($inline[$name])) { throw "Extracted file differs: $name" }
    $hashes[$name] = Get-Digest $path
}
$report = [ordered]@{
    version = $version; sourceCommit = $info.sourceCommit; sourceManifest = $manifestPath
    sourceManifestSha256 = $info.runtimeSourceManifestSha256; verifiedInputs = $manifest.Count
    executable = (Join-Path $preview 'app/agent-resource-manager.exe'); exeSha256 = $info.executableSha256
    launcher = (Join-Path $preview '启动试用版.cmd'); expectedData = (Join-Path $preview 'data')
    archive = $zip; zipSha256 = (Get-Digest $zip); bytes = (Get-Item -LiteralPath $zip).Length; files = $hashes
}
$report | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $output 'portable-review.json') -Encoding utf8
[pscustomobject]$report
