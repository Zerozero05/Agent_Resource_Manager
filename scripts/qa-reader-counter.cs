using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

class Counter {
  static readonly JavaScriptSerializer Json=new JavaScriptSerializer();
  static Process owner;
  static long handle,start;
  static string exe,arm;
  static Type stages;
  static void CheckOwner() {
    owner.Refresh();
    if(owner.HasExited || owner.StartTime.ToUniversalTime().ToFileTimeUtc()!=start ||
       owner.MainWindowHandle.ToInt64()!=handle || !String.Equals(owner.MainModule.FileName,exe,StringComparison.OrdinalIgnoreCase))
      throw new InvalidOperationException("Synthetic window ownership changed.");
  }
  static void Reply(string action,object receipt) {
    bool loaded=false;
    foreach(var a in AppDomain.CurrentDomain.GetAssemblies())if(a.GetName().Name=="UIAutomationClient")loaded=true;
    using(var self=Process.GetCurrentProcess()){
      Console.WriteLine(Json.Serialize(new {action=action,pid=self.Id,managedBytes=GC.GetTotalMemory(false),privateBytes=self.PrivateMemorySize64,actualAssembly=loaded,receipt=receipt}));
    }
  }
  static object Call(string name,params object[] args){return stages.GetMethod(name).Invoke(null,args);}
  static int Count(string name){return (int)stages.GetProperty(name).GetValue(null,null);}
  [STAThread] static int Main(string[] args){
    try{
      var s=Json.Deserialize<Dictionary<string,object>>(Encoding.UTF8.GetString(Convert.FromBase64String(args[0])));
      arm=(string)s["lifetimeCondition"];
      if(arm!="reader-idle" && arm!="reader-clear" && arm!="reader-retain")throw new InvalidOperationException("Unknown measured arm.");
      start=Convert.ToInt64(s["creationFileTime"]);handle=Convert.ToInt64(s["windowHandle"]);exe=(string)s["executable"];
      using(owner=Process.GetProcessById(Convert.ToInt32(s["pid"]))){
        var proof=owner.Handle;CheckOwner();Reply("ready",null);
        string line;
        while((line=Console.ReadLine())!=null){
          CheckOwner();
          if(line=="begin"){
            if(arm!="reader-idle"){
              stages=Assembly.LoadFrom(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"reader-ui.dll")).GetType("ReaderStages",true);
              Call("Attach",handle,owner.Id);
            }
            Reply(line,new {handshake=stages==null?0:1});
          }else if(line=="state all" || line=="state 0000" || line=="state 0001"){
            var value=line.Substring(6);
            if(stages!=null)for(int i=0;i<4;i++)Call("ReadState",value);
            Reply(line,new {reads=stages==null?0:4,expected=value});
          }else if(line=="collect"){
            bool release=arm=="reader-clear";
            if(stages!=null)Call("Collect",release);else{GC.Collect();GC.WaitForPendingFinalizers();GC.Collect();}
            Reply(line,new{strong=stages==null?0:Count("Strong"),live=stages==null?0:Count("Live"),released=release});
          }else if(line=="exit"){Reply(line,null);return 0;}
          else throw new InvalidOperationException("Unexpected query command.");
        }
      }
    }catch(Exception e){Console.Error.WriteLine(e);return 1;}
    return 0;
  }
}
