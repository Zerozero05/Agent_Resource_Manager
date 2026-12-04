param([Parameter(Mandatory)][string]$encoded)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$held = $null
$report = [ordered]@{
  method = 'post-measurement-owned-normal-quit'
  stage = 'verify'
  closedNormally = $false
  inputMethod = 'UIAutomation.Invoke'
  osInputSent = $false
  helpAttempts = 0
  quitAttempts = 0
  helpInvocations = 0
  quitInvocations = 0
  transientErrors = 0
  exitCode = $null
}

function Assert-Owned {
  $held.Refresh()
  if ($held.HasExited -or $held.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId -or
      $held.StartTime.ToUniversalTime().ToFileTimeUtc().ToString() -cne $spec.creationFileTime -or
      $held.MainModule.FileName -ine $exe -or $held.MainWindowHandle -ne $hwnd) {
    throw 'The captured manager process or window changed.'
  }
  [uint32]$owner = 0
  if ([DiagnosticOwnedExit]::GetWindowThreadProcessId($hwnd, [ref]$owner) -eq 0 -or $owner -ne $held.Id) {
    throw 'The captured native handle belongs to another process.'
  }
}
function Get-OwnedRoot {
  Assert-Owned
  $rootElement = [Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if ($null -eq $rootElement -or $rootElement.Current.ProcessId -ne $held.Id) {
    throw 'The captured window did not yield its owned UI Automation root.'
  }
  return $rootElement
}
function Find-AvailableButton([string]$key, [string]$title) {
  $report[$key+'Attempts']++
  try {
    $rootElement = Get-OwnedRoot
    $condition = [Windows.Automation.AndCondition]::new([Windows.Automation.Condition[]]@(
      [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$title),
      [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button),
      [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::IsOffscreenProperty,$false)
    ))
    $matches = $rootElement.FindAll([Windows.Automation.TreeScope]::Descendants,$condition)
    if ($matches.Count -gt 1) { throw "The exact visible owned control is ambiguous: $title." }
    if ($matches.Count -eq 1 -and $matches[0].Current.IsEnabled) { return $matches[0] }
  } catch {
    $cause = $_.Exception.GetBaseException()
    if ($cause -isnot [Windows.Automation.ElementNotAvailableException] -and
        !($cause -is [Runtime.InteropServices.COMException] -and $cause.HResult -eq -2147220991)) { throw }
    $report.transientErrors++
  }
  return $null
}
function Wait-AvailableButton([string]$key, [string]$title) {
  $clock=[Diagnostics.Stopwatch]::StartNew()
  do {
    $button = Find-AvailableButton $key $title
    if ($null -ne $button) { return $button }
    Start-Sleep -Milliseconds 75
  } while ($clock.ElapsedMilliseconds -lt 15000)
  throw "The owned enabled button did not become available in 15 seconds: $title."
}
function Invoke-OwnedButtonOnce([string]$key, $button) {
  Assert-Owned
  if ($report[$key+'Invocations'] -ne 0) { throw "The $key invocation has already been attempted." }
  $pattern = $null
  if (!$button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)) {
    throw "The owned $key button did not offer Invoke."
  }
  $report[$key+'Invocations']++
  $pattern.Invoke()
}
function Get-FailureNodes {
  $rootElement = Get-OwnedRoot
  $typeProperty=[Windows.Automation.AutomationElement]::ControlTypeProperty
  $nameProperty=[Windows.Automation.AutomationElement]::NameProperty
  $types=[Windows.Automation.ControlType]
  $conditions=[Windows.Automation.Condition[]]@(
    [Windows.Automation.PropertyCondition]::new($typeProperty,$types::Window),
    [Windows.Automation.PropertyCondition]::new($typeProperty,$types::Menu),
    [Windows.Automation.PropertyCondition]::new($typeProperty,$types::Button),
    [Windows.Automation.PropertyCondition]::new($nameProperty,'快捷键说明')
  )
  $cache=[Windows.Automation.CacheRequest]::new()
  foreach ($prop in $typeProperty,$nameProperty,[Windows.Automation.AutomationElement]::IsOffscreenProperty,[Windows.Automation.AutomationElement]::IsEnabledProperty) {
    $cache.Add($prop)
  }
  $scope=$cache.Activate()
  try {
    $found=$rootElement.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.OrCondition]::new($conditions))
    $examples=@(); $relevant=@()
    foreach ($e in $found) {
      $v=$e.Cached
      $n=[string]$v.Name
      $c=$v.ControlType.ProgrammaticName
      $item=[ordered]@{name=$n.Substring(0,[Math]::Min(80,$n.Length));type=$c;offscreen=$v.IsOffscreen;enabled=$v.IsEnabled}
      if ($examples.Count -lt 18) { $examples+=,$item }
      if ($relevant.Count -lt 18 -and ($n -in @('工作区快捷键','关闭快捷键说明','完全退出管理器','关闭全部界面','快捷键说明') -or $c -in @('ControlType.Window','ControlType.Menu'))) { $relevant+=,$item }
    }
    return [ordered]@{root=$rootElement.Current.Name;matches=$found.Count;targetAndPopupNodes=$relevant;sample=$examples}
  } finally { $scope.Dispose() }
}
try {
  if ($env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:RUNNER_OS -cne 'Windows' -or
      $env:GITHUB_REPOSITORY -ine 'Zerozero05/Agent_Resource_Manager' -or ![Environment]::UserInteractive -or
      [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) { throw 'A private hosted Windows test desktop is required.' }
  $spec = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($encoded)) | ConvertFrom-Json
  $exe = [IO.Path]::GetFullPath((Join-Path $env:RUNNER_TEMP 'arm-native-performance/agent-resource-manager.exe'))
  if ($spec.pid -le 0 -or $spec.creationFileTime -cnotmatch '^[0-9]+$' -or [long]$spec.windowHandle -le 0 -or
      $null -eq $spec.executable -or [IO.Path]::GetFullPath([string]$spec.executable) -ine $exe) { throw 'Incomplete or unexpected frozen process identity.' }
  $hwnd=[IntPtr][long]$spec.windowHandle
  $report.pid=[int]$spec.pid; $report.creationFileTime=[string]$spec.creationFileTime; $report.windowHandle=$hwnd.ToInt64()
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DiagnosticOwnedExit {
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("kernel32.dll", SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)]
  public static extern bool GetExitCodeProcess(Microsoft.Win32.SafeHandles.SafeProcessHandle process, out uint exitCode);
}
'@
  $held=[Diagnostics.Process]::GetProcessById([int]$spec.pid)
  Assert-Owned
  $handle=$held.SafeHandle
  $report.stage='locate-help-or-quit'
  $button=Find-AvailableButton 'quit' '完全退出管理器'
  if ($null -eq $button) {
    $help=Wait-AvailableButton 'help' '工作区快捷键'
    $report.stage='invoke-help'
    Invoke-OwnedButtonOnce 'help' $help
    $report.stage='locate-quit'
    $button=Wait-AvailableButton 'quit' '完全退出管理器'
  }
  $report.stage='invoke-quit'
  Invoke-OwnedButtonOnce 'quit' $button
  $report.stage='wait-for-exit'
  if (!$held.WaitForExit(15000)) { throw 'The original manager did not exit within 15 seconds.' }
  [uint32]$code=0
  if (![DiagnosticOwnedExit]::GetExitCodeProcess($handle,[ref]$code)) { throw 'Windows did not return the exit code of the original process.' }
  $report.exitCode=$code
  if ($code -ne 0) { throw "The original process exited with code $code." }
  $report.closedNormally=$true
  $report.stage='complete'
} catch {
  $report.error=$_.Exception.GetBaseException().Message
  if ($null -ne $held -and !$held.HasExited) {
    try { $report.diagnostic=Get-FailureNodes } catch { $report.diagnosticError=$_.Exception.GetBaseException().Message }
  }
} finally {
  if ($null -ne $held) { $held.Dispose() }
}
[Console]::Out.WriteLine(($report | ConvertTo-Json -Depth 7 -Compress))
if (!$report.closedNormally) { exit 1 }

