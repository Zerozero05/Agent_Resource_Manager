param([Parameter(Mandatory)][string]$Spec64)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$spec=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Spec64))|ConvertFrom-Json
$held=[Diagnostics.Process]::GetProcessById([int]$spec.pid)
$null=$held.Handle
function Assert-Owner {
  $held.Refresh()
  if ($held.HasExited -or $held.StartTime.ToUniversalTime().ToFileTimeUtc().ToString() -cne $spec.creationFileTime -or
      $held.MainWindowHandle.ToInt64() -ne $spec.windowHandle -or $held.MainModule.FileName -ine $spec.executable) { throw 'Exact synthetic window identity changed.' }
}
function Reply($cmd,$receipt) {
  $p=Get-Process -Id $PID
  [Console]::WriteLine((@{action=$cmd;pid=$PID;managedBytes=[GC]::GetTotalMemory($false);privateBytes=$p.PrivateMemorySize64;
    actualAssembly=@([AppDomain]::CurrentDomain.GetAssemblies() | Where-Object {$_.GetName().Name -eq 'UIAutomationClient'}).Count -gt 0;receipt=$receipt}|ConvertTo-Json -Depth 4 -Compress))
}
$observes=$spec.lifetimeCondition -ne 'reader-idle'
try {
  Assert-Owner
  Reply 'ready' $null
  while($cmd=[Console]::ReadLine()) {
    Assert-Owner
    if($cmd -eq 'begin' -and $observes) {
      Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase
      $refs=@([Windows.Automation.AutomationElement].Assembly.Location,[Windows.Automation.ControlType].Assembly.Location,[Windows.Rect].Assembly.Location,
        ([IO.Path]::Combine($PSHOME,'ref','System.Runtime.dll')),([IO.Path]::Combine($PSHOME,'ref','System.Collections.dll')))
      Add-Type -ReferencedAssemblies $refs -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using System.Windows.Automation;
public static class ReaderStages {
  static AutomationElement root;
  static readonly List<object> held=new List<object>();
  static readonly List<WeakReference> weak=new List<WeakReference>();
  static readonly Condition find=new AndCondition(new PropertyCondition(AutomationElement.NameProperty,"搜索 Skill"),new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Edit));
  public static void Attach(long handle,int pid) {
    root=AutomationElement.FromHandle(new IntPtr(handle));
    if(root.Current.ProcessId!=pid)throw new InvalidOperationException("Root owner changed.");
    // One handshake with the WebView descendant, identical in both connected arms.
    Read(false);
  }
  [MethodImpl(MethodImplOptions.NoInlining)]
  public static void Read(bool retain) {
    var entries=root.FindAll(TreeScope.Descendants,find);
    if(entries.Count!=1)throw new InvalidOperationException("Expected one owned search control.");
    var edit=entries[0];
    if(!edit.Current.IsEnabled||edit.Current.IsOffscreen)throw new InvalidOperationException("Search unavailable.");
    var value=(ValuePattern)edit.GetCurrentPattern(ValuePattern.Pattern);
    if(value.Current.Value!="")throw new InvalidOperationException("Expected empty visible search.");
    if(retain){held.Add(edit);held.Add(value);weak.Add(new WeakReference(edit));weak.Add(new WeakReference(value));}
  }
  public static void Collect(bool release) {
    if(release)held.Clear();
    GC.Collect();GC.WaitForPendingFinalizers();GC.Collect();
  }
  public static int Strong {get{return held.Count;}}
  public static int DistinctWrappers {get{
    int count=0;
    for(int i=0;i<held.Count;i++){
      bool seen=false;for(int j=0;j<i;j++)if(Object.ReferenceEquals(held[i],held[j])){seen=true;break;}
      if(!seen)count++;
    }
    return count;
  }}
  public static int Live {get{int count=0;foreach(var w in weak) if(w.IsAlive)count++;return count;}}
}
'@
      [ReaderStages]::Attach([long]$spec.windowHandle,[int]$spec.pid)
      Reply $cmd @{handshake=1};continue
    }
    if($cmd -eq 'query') {
      $clock=[Diagnostics.Stopwatch]::StartNew()
      for($i=0;$i -lt 120;$i++) {
        $wait=($i*80)-$clock.Elapsed.TotalMilliseconds
        if($wait -gt 0){Start-Sleep -Milliseconds ([int]$wait)}
        if($observes){[ReaderStages]::Read($true)}
      }
      $actual=if($observes){120}else{0}
      $heldCount=if($observes){[ReaderStages]::Strong}else{0}
      $distinct=if($observes){[ReaderStages]::DistinctWrappers}else{0}
      Reply $cmd @{reads=$actual;strong=$heldCount;distinctWrappers=$distinct;elapsedMs=$clock.Elapsed.TotalMilliseconds};continue
    }
    if($cmd -eq 'collect') {
      $release=$spec.lifetimeCondition -eq 'reader-clear'
      if($observes){[ReaderStages]::Collect($release);Reply $cmd @{strong=[ReaderStages]::Strong;live=[ReaderStages]::Live;released=$release}}
      else{[GC]::Collect();[GC]::WaitForPendingFinalizers();[GC]::Collect();Reply $cmd @{strong=0;live=0;released=$false}}
      continue
    }
    if($cmd -eq 'exit'){Reply $cmd $null;break}
    if($cmd -eq 'begin' -and -not $observes){Reply $cmd @{handshake=0};continue}
    throw 'Unexpected observer command.'
  }
}catch { [Console]::Error.WriteLine($_.ToString());exit 1 }finally{$held.Dispose()}
