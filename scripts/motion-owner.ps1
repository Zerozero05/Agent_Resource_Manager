param([Parameter(Mandatory)][int]$Port,[Parameter(Mandatory)][int]$ManagerPid)
$ErrorActionPreference = 'Stop'
$listeners = @(Get-NetTCPConnection -LocalPort $Port -State Listen)
if ($listeners.Count -eq 0 -or @($listeners | Where-Object LocalAddress -notin '127.0.0.1','::1').Count -ne 0) {
    throw 'The isolated debugger must only listen on loopback.'
}
foreach ($listener in $listeners) {
    $browser = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
    if ($browser.Name -ine 'msedgewebview2.exe') { throw 'The loopback endpoint does not belong to WebView2.' }
    $cursor = $browser
    for ($hop = 0; $hop -lt 5 -and $cursor -and $cursor.ProcessId -ne $ManagerPid; $hop++) {
        $next = Get-CimInstance Win32_Process -Filter "ProcessId=$($cursor.ParentProcessId)"
        if (-not $next -or $next.CreationDate -gt $cursor.CreationDate) { throw 'The WebView process owner changed.' }
        $cursor = $next
    }
    if ($cursor.ProcessId -ne $ManagerPid -or $cursor.Name -ine 'agent-resource-manager.exe') {
        throw 'The WebView2 endpoint does not match the exact isolated manager.'
    }
}
@{ owned = $true } | ConvertTo-Json -Compress
