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
    var timer=System.Diagnostics.Stopwatch.StartNew();
    while(true){
      try{Read(false);break;}catch(InvalidOperationException){if(timer.ElapsedMilliseconds>=7000)throw;}catch(ElementNotAvailableException){if(timer.ElapsedMilliseconds>=7000)throw;}
      System.Threading.Thread.Sleep(80);
    }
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
  public static void ReadState(string state){
    var search=root.FindFirst(TreeScope.Descendants,find);
    if(search==null || !search.Current.IsEnabled)throw new InvalidOperationException("Owned search missing.");
    var value=(ValuePattern)search.GetCurrentPattern(ValuePattern.Pattern);
    if(value.Current.Value!=(state=="all"?"":"perf-skill-"+state))throw new InvalidOperationException("Wrong search value.");
    var table=root.FindFirst(TreeScope.Descendants,new PropertyCondition(AutomationElement.NameProperty,"可横向滚动的 Skill 列表"));
    if(table==null)throw new InvalidOperationException("Owned table missing.");
    var found=new List<string>();var cache=new CacheRequest();cache.Add(AutomationElement.NameProperty);
    using(cache.Activate()){
      var buttons=table.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Button));
      foreach(AutomationElement el in buttons){var name=el.Cached.Name;if(System.Text.RegularExpressions.Regex.IsMatch(name,@"^Perf Skill [0-9]{4}$"))found.Add(name);}
    }
    if(found.Count!=(state=="all"?20:1) || (state!="all"&&found[0]!="Perf Skill "+state))throw new InvalidOperationException("Unexpected library rows.");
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