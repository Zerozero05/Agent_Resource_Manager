param([string]$encoded)
$ErrorActionPreference='Stop'
$spec=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($encoded))|ConvertFrom-Json
$held=Get-Process -Id $spec.pid -ErrorAction Stop
if(-not $spec.windowHandle){$spec | Add-Member -NotePropertyName windowHandle -NotePropertyValue ($held.MainWindowHandle.ToInt64())}
function Check-Owned {
  $held.Refresh()
  if($held.HasExited -or $held.StartTime.ToUniversalTime().ToFileTimeUtc().ToString() -cne $spec.creationFileTime -or -not [string]::Equals($held.MainModule.FileName,$spec.executable,[StringComparison]::OrdinalIgnoreCase)){throw 'Independent observer application identity changed.'}
}
function Quit-Owned {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class PairedDiagnosticQuit { [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid); }'
  $hwnd=[IntPtr][long]$spec.windowHandle
  function Find-OwnedButton([string]$name) {
    Check-Owned
    [uint32]$owner=0
    if(-not [PairedDiagnosticQuit]::GetWindowThreadProcessId($hwnd,[ref]$owner) -or $owner -ne $spec.pid -or $held.MainWindowHandle -ne $hwnd){throw 'The exact diagnostic window is unavailable for normal Quit.'}
    $root=[Windows.Automation.AutomationElement]::FromHandle($hwnd)
    if($root.Current.ProcessId -ne $spec.pid){throw 'Closing automation scope has another owner.'}
    $conditions=[Windows.Automation.Condition[]]@(
      [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$name),
      [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button),
      [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::IsOffscreenProperty,$false)
    )
    $found=$root.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.AndCondition]::new($conditions))
    if($found.Count -gt 1){throw 'Normal Quit requires an unambiguous owned button.'}
    if($found.Count -eq 1 -and $found[0].Current.IsEnabled){return $found[0]}
    return $null
  }
  function Invoke-OwnedButton($button) {
    Check-Owned
    [uint32]$owner=0
    if(-not [PairedDiagnosticQuit]::GetWindowThreadProcessId($hwnd,[ref]$owner) -or $owner -ne $spec.pid -or $held.MainWindowHandle -ne $hwnd){throw 'Normal Quit target ownership changed.'}
    $pattern=$null
    if(-not $button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){throw 'Owned Quit button must expose Invoke.'}
    $pattern.Invoke()
  }
  $quit=Find-OwnedButton '完全退出管理器'
  if(-not $quit) {
    $help=Find-OwnedButton '工作区快捷键'
    if(-not $help){throw 'Owned help button was not found for normal Quit.'}
    Invoke-OwnedButton $help
    $timer=[Diagnostics.Stopwatch]::StartNew()
    do { $quit=Find-OwnedButton '完全退出管理器'; if(-not $quit){Start-Sleep -Milliseconds 100} } while(-not $quit -and $timer.ElapsedMilliseconds -lt 10000)
    if(-not $quit){throw 'Owned normal Quit did not appear.'}
  }
  Invoke-OwnedButton $quit
}

try{Check-Owned;Quit-Owned;if(-not $held.WaitForExit(15000) -or $held.ExitCode -ne 0){throw "Normal exit failed."}}finally{$held.Dispose()}
