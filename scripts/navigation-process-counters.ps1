param(
    [Parameter(Mandatory)][int]$ManagerPid,
    [Parameter(Mandatory)][long]$Birth,
    [Parameter(Mandatory)][string]$Executable
)
$ErrorActionPreference = 'Stop'
function Assert-Owner {
    $owner = Get-Process -Id $ManagerPid -ErrorAction Stop
    if ($owner.StartTime.ToUniversalTime().ToFileTimeUtc() -ne $Birth -or $owner.Path -ine $Executable) {
        throw 'The diagnostic owner identity changed.'
    }
}
Assert-Owner
$rows = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CommandLine)
$ids = [Collections.Generic.HashSet[int]]::new()
[void]$ids.Add($ManagerPid)
do {
    $count = $ids.Count
    foreach ($row in $rows) {
        if ($ids.Contains([int]$row.ParentProcessId)) { [void]$ids.Add([int]$row.ProcessId) }
    }
} while ($ids.Count -gt $count)
$values = @(foreach ($row in $rows) {
    if (-not $ids.Contains([int]$row.ProcessId)) { continue }
    $proc = Get-Process -Id $row.ProcessId -ErrorAction Stop
    $born = $proc.StartTime.ToUniversalTime().ToFileTimeUtc()
    if ($born -lt $Birth) { throw 'A reported child predates the owner.' }
    $role = 'native-child'
    if ($row.ProcessId -eq $ManagerPid) { $role = 'manager' }
    elseif ($row.Name -eq 'msedgewebview2.exe') {
        $role = 'webview-browser'
        if ($row.CommandLine -match '--type=([a-zA-Z-]+)') { $role = 'webview-' + $Matches[1] }
    }
    [ordered]@{pid=[int]$row.ProcessId; parent=[int]$row.ParentProcessId; birth=$born.ToString(); role=$role
        privateBytes=$proc.PrivateMemorySize64; workingSetBytes=$proc.WorkingSet64}
})
Assert-Owner
if (@($values | Where-Object role -eq 'manager').Count -ne 1 -or @($values | Where-Object role -eq 'webview-renderer').Count -lt 1) {
    throw 'The exact manager and a renderer are required.'
}
ConvertTo-Json -InputObject $values -Compress
