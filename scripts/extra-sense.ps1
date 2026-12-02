param([Parameter(Mandatory)][string]$Spec)
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
if ($env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:RUNNER_OS -cne 'Windows' -or $env:GITHUB_REPOSITORY -ine 'Zerozero05/Agent_Resource_Manager') { throw 'Hosted Windows only.' }
$s=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Spec))|ConvertFrom-Json
$exe=[IO.Path]::GetFullPath((Join-Path $env:RUNNER_TEMP 'arm-native-performance/agent-resource-manager.exe'))
if ($s.pid -le 0 -or $s.creationFileTime -cnotmatch '^[0-9]+$' -or $s.windowHandle -le 0 -or $s.executable -ine $exe) { throw 'Invalid process identity.' }
$hwnd=[IntPtr][long]$s.windowHandle
$proc=[Diagnostics.Process]::GetProcessById([int]$s.pid)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ExtraWindowSense {
 [StructLayout(LayoutKind.Sequential)] public struct RECT {public int left,top,right,bottom;}
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
}
'@
function Owned {
 $proc.Refresh(); [uint32]$owner=0; $frame=[ExtraWindowSense+RECT]::new()
 if ($proc.HasExited -or $proc.MainWindowHandle -ne $hwnd -or $proc.MainModule.FileName -ine $exe -or
     $proc.StartTime.ToUniversalTime().ToFileTimeUtc().ToString() -cne $s.creationFileTime -or
     $proc.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId -or
     ![ExtraWindowSense]::GetWindowThreadProcessId($hwnd,[ref]$owner) -or $owner -ne $proc.Id -or
     [ExtraWindowSense]::GetForegroundWindow() -ne $hwnd -or [ExtraWindowSense]::GetDpiForWindow($hwnd) -ne 96 -or
     ![ExtraWindowSense]::GetWindowRect($hwnd,[ref]$frame) -or $frame.left -ne $s.left -or $frame.top -ne $s.top -or
     $frame.right-$frame.left -ne 960 -or $frame.bottom-$frame.top -ne 650) {throw 'Owned foreground, frame or DPI changed.'}
}
$AE=[Windows.Automation.AutomationElement]; $CT=[Windows.Automation.ControlType]; $desc=[Windows.Automation.TreeScope]::Descendants
$paragraph='仅用于隔离的本地性能验收，不调用外部程序，不连接远端。'
function Named($scope,[string]$name,$type) {
 if ($null -eq $scope) {return $null}
 $c=[Windows.Automation.PropertyCondition]::new($AE::NameProperty,$name)
 if ($null -ne $type) {
  $c=[Windows.Automation.AndCondition]::new([Windows.Automation.Condition[]]@($c,[Windows.Automation.PropertyCondition]::new($AE::ControlTypeProperty,$type)))
 }
 return $scope.FindFirst($desc,$c)
}
function Info($el) {
 if ($null -eq $el) {return $null}
 $v=$el.Current;$rect=$v.BoundingRectangle;$box=$null;$point=$null
 if (!$rect.IsEmpty -and !$v.IsOffscreen -and $rect.Width -ge 2 -and $rect.Height -ge 2) {
  $x=[int][Math]::Max(8,[Math]::Ceiling($rect.Left-$s.left)); $y=[int][Math]::Max(31,[Math]::Ceiling($rect.Top-$s.top))
  $r=[int][Math]::Min(952,[Math]::Floor($rect.Right-$s.left)); $b=[int][Math]::Min(642,[Math]::Floor($rect.Bottom-$s.top))
  if($r-$x -ge 8 -and $b-$y -ge 8){$box=@($x,$y,($r-$x),($b-$y));$point=@{x=[int]($x+[Math]::Floor(($r-$x)/2));y=[int]($y+[Math]::Floor(($b-$y)/2))}}
 }
 $selected=$null;$pattern=$null
 if($el.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern,[ref]$pattern)){$selected=$pattern.Current.IsSelected}
 return [ordered]@{name=$v.Name;type=$v.ControlType.ProgrammaticName;enabled=$v.IsEnabled;offscreen=$v.IsOffscreen;box=$box;point=$point;selected=$selected;runtimeId=($el.GetRuntimeId() -join '.')}
}
function Snapshot([string]$kind){
 Owned
 $root=$AE::FromHandle($hwnd); if($root.Current.ProcessId -ne $proc.Id){throw 'Different UI Automation root.'}
 if ($kind -eq 'check') {
  $condition=[Windows.Automation.AndCondition]::new([Windows.Automation.Condition[]]@(
   [Windows.Automation.PropertyCondition]::new($AE::NameProperty,'检查本地与 GitHub 变化'),
   [Windows.Automation.PropertyCondition]::new($AE::ControlTypeProperty,$CT::Button),
   [Windows.Automation.PropertyCondition]::new($AE::IsOffscreenProperty,$false),
   [Windows.Automation.PropertyCondition]::new($AE::IsEnabledProperty,$true)
  ))
  $buttons=$root.FindAll($desc,$condition);if($buttons.Count -gt 1){throw 'Ambiguous owned check control.'}
  $button=if($buttons.Count -eq 1){Info $buttons[0]}else{$null}
  Owned
  return [ordered]@{check=$button}
 }
 $tabs=Named $root '工作区标签' $null; $homeItems=@();$docItems=@();$allTabs=@()
 if($tabs) {
  $list=$tabs.FindAll($desc,[Windows.Automation.PropertyCondition]::new($AE::ControlTypeProperty,$CT::TabItem))
  foreach($t in $list){$it=Info $t;$allTabs+=,$it.name;if($it.name -match '^工作台(?:\s|$)'){$homeItems+=,$it};if($it.name -eq 'Perf Skill 0000'){$docItems+=,$it}}
 }
 if($homeItems.Count -gt 1 -or $docItems.Count -gt 1){throw 'Ambiguous workspace tabs.'}
 $u=[ordered]@{home=($homeItems|Select-Object -First 1);doc=($docItems|Select-Object -First 1);tabs=$allTabs}
 if ($kind -eq 'document') {
  $docs=Named $root 'Skill 详情' $null
  $u.detailTab=Info (Named $docs '说明' $CT::TabItem)
  $u.paragraph=Info (Named $root $paragraph $CT::Text)
 } else {
  $filter=Named $root '来源筛选' $null
  $u.github=Info (Named $filter 'GitHub' $CT::Button);$u.allFilter=Info (Named $filter '全部' $CT::Button)
  $u.empty=Info (Named $root '当前筛选无结果' $null)
  $table=Named $root '可横向滚动的 Skill 列表' $null;$edit=Named $root '搜索 Skill' $CT::Edit
  $patt=$null;$u.searchValue=$null;if($edit -and $edit.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$patt)){$u.searchValue=$patt.Current.Value}
  $u.rowTitles=@();$u.first=$null
  if($table) {
   $cache=[Windows.Automation.CacheRequest]::new();$cache.Add($AE::NameProperty)
   $active=$cache.Activate()
   try{$buttons=$table.FindAll($desc,[Windows.Automation.PropertyCondition]::new($AE::ControlTypeProperty,$CT::Button))}
   finally{$active.Dispose()}
   foreach($button in $buttons){$label=$button.Cached.Name;if($label -match '^Perf Skill [0-9]{4}$'){$u.rowTitles+=,$label;if($label -eq 'Perf Skill 0000'){$u.first=Info $button}}}
  }
 }
 Owned
 return $u
}
try{
 [Console]::Out.WriteLine('{"ready":true}')
 while($null -ne ($line=[Console]::ReadLine())){
  if($line -eq 'stop'){break}
  if($line -notin @('library','document','check')){throw 'Unsupported read-only query.'}
  try{$reply=@{ok=$true;value=(Snapshot $line)}}catch{$reply=@{ok=$false;error=$_.Exception.GetBaseException().Message}}
  [Console]::Out.WriteLine(($reply|ConvertTo-Json -Depth 8 -Compress))
 }
}finally{$proc.Dispose()}

