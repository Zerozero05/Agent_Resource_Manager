$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:RUNNER_OS -cne 'Windows' -or $env:GITHUB_REPOSITORY -cne 'Zerozero05/Agent_Resource_Manager' -or -not [Environment]::UserInteractive) {
    throw 'This diagnostic requires an isolated hosted Windows runner.'
}
$root = 'D:\arm-renderer-phases-279abf1'
if ((Test-Path -LiteralPath $root) -or (Get-Process -Name 'agent-resource-manager','skill-manager' -ErrorAction SilentlyContinue)) {
    throw 'A fixture directory or manager already exists.'
}
if ($env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -or $env:WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER) {
    throw 'Unanticipated WebView2 diagnostic environment.'
}
New-Item -ItemType Directory -Path $root | Out-Null
$report = (New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP 'arm-renderer-memory-phases')).FullName
$exe = (Resolve-Path -LiteralPath 'src-tauri\target\release\agent-resource-manager.exe').ProviderPath
$manifest = [ordered]@{
    status = 'running'
    parent = (git rev-parse HEAD~2)
    head = $env:GITHUB_SHA
    build = 'diagnostic-only'
    sha256 = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
    image = $env:ImageVersion
    cpu = (Get-CimInstance Win32_Processor | Select-Object -First 1 -ExpandProperty Name)
    windows = [Environment]::OSVersion.Version.ToString()
    groups = @()
}
function Save-Report($path, $value) {
    $value | ConvertTo-Json -Depth 18 | Set-Content -LiteralPath $path -Encoding utf8NoBOM
}
function Read-OwnedProcesses($owner, $birth, $fixture) {
    if ($owner.HasExited -or $owner.StartTime.ToUniversalTime().ToFileTimeUtc() -ne $birth) {
        throw 'The exact test application is no longer running.'
    }
    $rows = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'")
    $browsers = @($rows | Where-Object { $_.ParentProcessId -eq $owner.Id -and $_.CommandLine -notmatch '(?:^|\s)--type=' })
    if ($browsers.Count -ne 1 -or $browsers[0].CommandLine.IndexOf($fixture, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
        throw 'Expected a unique owned WebView2 browser in the synthetic profile.'
    }
    $processes = @([pscustomobject]@{ role = 'manager'; id = $owner.Id }, [pscustomobject]@{ role = 'browser'; id = $browsers[0].ProcessId })
    $ownedIds = @($browsers[0].ProcessId)
    foreach ($child in $rows) {
        if ($child.ParentProcessId -eq $browsers[0].ProcessId) {
            $role = if ($child.CommandLine -match '(?:^|\s)--type=([^\s]+)') { $Matches[1] } else { 'other' }
            $processes += [pscustomobject]@{ role = $role; id = $child.ProcessId }
            $ownedIds += $child.ProcessId
        }
    }
    if (@($processes | Where-Object role -eq 'renderer').Count -ne 1) {
        throw 'Expected one renderer for the single WebView.'
    }
    # Current WebView2 places its process types directly below the browser. Flag a changed topology.
    if (@($rows | Where-Object { $_.ParentProcessId -in $ownedIds -and $_.ProcessId -notin $ownedIds }).Count) {
        throw 'Unexpected nested WebView2 child process.'
    }
    foreach ($entry in $processes) {
        $item = Get-Process -Id $entry.id -ErrorAction Stop
        try {
            [ordered]@{ role = $entry.role; pid = $item.Id
                born = $item.StartTime.ToUniversalTime().ToFileTimeUtc().ToString()
                privateBytes = $item.PrivateMemorySize64; workingSet = $item.WorkingSet64
                handles = $item.HandleCount; cpuMs = $item.TotalProcessorTime.TotalMilliseconds; version = $item.ProductVersion }
        } finally { $item.Dispose() }
    }
}

$phases = @('baseline','idle','search','document','check')
$stages = @($phases | ForEach-Object { "$_-natural"; "$_-collected" })
try {
    foreach ($variant in @('search-first','check-first')) {
        $fixture = Join-Path $root $variant
        $target = (New-Item -ItemType Directory -Path (Join-Path $report $variant)).FullName
        node ./scripts/renderer-memory-fixture.mjs prepare $variant
        if ($LASTEXITCODE -ne 0) { throw 'Preparing synthetic fixture failed.' }
        $info = [Diagnostics.ProcessStartInfo]::new($exe)
        $info.WorkingDirectory = Split-Path -Parent $exe
        $info.UseShellExecute = $false
        $info.ArgumentList.Add('--data-dir')
        $info.ArgumentList.Add((Join-Path $fixture 'data'))
        $info.Environment['ARM_RENDERER_PROBE_VARIANT'] = $variant
        foreach ($key in @('GH_TOKEN','GITHUB_TOKEN','WEBVIEW2_USER_DATA_FOLDER','SKILL_MANAGER_DATA_DIR')) { [void]$info.Environment.Remove($key) }
        $owner = [Diagnostics.Process]::Start($info)
        try {
            $birth = $owner.StartTime.ToUniversalTime().ToFileTimeUtc()
            $watch = [Diagnostics.Stopwatch]::StartNew()
            $seen = @{}
            while (-not $owner.HasExited) {
                if ($watch.Elapsed.TotalMinutes -gt 5) { throw 'Timed out waiting for the owned diagnostic.' }
                foreach ($stage in $stages) {
                    $file = Join-Path $fixture "probe-$stage.json"
                    if ($seen.ContainsKey($stage) -or -not (Test-Path -LiteralPath $file)) { continue }
                    $record = Get-Content -Raw -LiteralPath $file -Encoding UTF8 | ConvertFrom-Json -DateKind String
                    if ($record.pid -ne $owner.Id -or $record.variant -cne $variant -or $record.stage -cne $stage -or $record.heap.usedSize -le 0 -or $record.dom.nodes -le 0 -or $record.tabs -ne 1 -or $record.rows -ne 20) {
                        throw 'Incomplete or mismatched sample.'
                    }
                    $now = [DateTimeOffset]::UtcNow
                    $native = @(Read-OwnedProcesses $owner $birth $fixture)
                    Save-Report (Join-Path $target "native-$stage.json") ([ordered]@{
                        observedAt = $now.ToString('o')
                        startAfterPageMs = ($now - [DateTimeOffset]::Parse($record.time)).TotalMilliseconds
                        finishAfterPageMs = ([DateTimeOffset]::UtcNow - [DateTimeOffset]::Parse($record.time)).TotalMilliseconds
                        processes = $native
                    })
                    Copy-Item -LiteralPath $file -Destination $target
                    $seen[$stage] = $true
                    New-Item -ItemType File -Path (Join-Path $fixture "native-$stage.ready") | Out-Null
                    Write-Host "$variant $stage"
                }
                Start-Sleep -Milliseconds 120
                $owner.Refresh()
            }
            $owner.WaitForExit()
            $failurePath = Join-Path $fixture 'probe-failure.json'
            if (Test-Path -LiteralPath $failurePath) {
                Copy-Item -LiteralPath $failurePath -Destination $target
                $reason = (Get-Content -Raw -LiteralPath $failurePath -Encoding UTF8 | ConvertFrom-Json).reason
                throw "In-window diagnostic failed: $reason"
            }
            if ($owner.ExitCode -ne 0 -or $seen.Count -ne $stages.Count) {
                throw "Incomplete sampling or exit for $variant (code $($owner.ExitCode), $($seen.Count) samples)."
            }
            node ./scripts/renderer-memory-fixture.mjs verify $variant $target
            if ($LASTEXITCODE -ne 0) { throw 'Synthetic data, profile or check receipts failed verification.' }
            $manifest.groups += @([ordered]@{ variant = $variant; samples = $seen.Count; normalExit = $true; elapsedMs = $watch.Elapsed.TotalMilliseconds })
        } finally { $owner.Dispose() }
    }
    $manifest.status = 'complete'
} catch {
    $manifest.status = 'failed'
    $manifest.error = $_.Exception.Message
    throw
} finally {
    Save-Report (Join-Path $report 'manifest.json') $manifest
}
