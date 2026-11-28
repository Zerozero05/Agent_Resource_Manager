using System;
using System.Diagnostics;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

// Used only by the disposable Windows wrapper. This observer reads window metadata, never input or pixels.
public sealed class WarmupWindowObserver : IDisposable {
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
    delegate bool Visitor(IntPtr hwnd, IntPtr argument);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visitor visitor, IntPtr unused);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd,StringBuilder buffer,int size);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd,out Rect rect);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd,uint attr,out uint value,uint size);
    readonly string executable;
    readonly List<string> rows = new List<string>();
    string previous;
    IntPtr manager;
    volatile bool stopping;
    Task worker;
    public WarmupWindowObserver(string path) {
        executable=path;
        worker=Task.Run(() => {
            var watch=Stopwatch.StartNew();
            while(!stopping && watch.Elapsed < TimeSpan.FromSeconds(60)) {
                try { Observe(false); } catch(Exception e) { Record("observer-error "+e.GetType().Name); }
                Thread.Sleep(75);
            }
        });
    }
    static string WindowClass(IntPtr h) {
        var b=new StringBuilder(200); GetClassName(h,b,b.Capacity); return b.ToString();
    }
    void FindManager() {
        EnumWindows((h,a) => {
            if(!IsWindowVisible(h)||WindowClass(h)!="Tauri Window") return true;
            GetWindowThreadProcessId(h,out uint pid);
            try {
                using(var p=Process.GetProcessById((int)pid)) {
                    if(!String.Equals(p.MainModule.FileName,executable,StringComparison.OrdinalIgnoreCase)) return true;
                }
            } catch(Exception) {return true;}
            manager=h;
            return false;
        },IntPtr.Zero);
    }
    void Record(string text) {
        lock(rows) {
            if(rows.Count>=2048 || previous==text) return;
            rows.Add(DateTime.UtcNow.ToString("O")+" tick="+Environment.TickCount64+" "+text);
            previous=text;
        }
    }
    void Observe(bool final) {
        if(manager==IntPtr.Zero) FindManager();
        if(manager==IntPtr.Zero||!GetWindowRect(manager,out Rect owned)) {Record("manager-not-yet-visible");return;}
        var windows=new List<string>();
        for(IntPtr h=GetWindow(manager,3); h!=IntPtr.Zero;h=GetWindow(h,3)) {
            if(!IsWindowVisible(h)||IsIconic(h)||(DwmGetWindowAttribute(h,14,out uint cloaked,4)==0&&cloaked!=0)) continue;
            if(!GetWindowRect(h,out Rect r)||r.Left>=owned.Right||r.Right<=owned.Left||r.Top>=owned.Bottom||r.Bottom<=owned.Top)continue;
            GetWindowThreadProcessId(h,out uint pid);
            string proc="unavailable";
            try {using(var p=Process.GetProcessById((int)pid))proc=p.ProcessName;}catch(Exception){}
            windows.Add("hwnd="+h.ToInt64()+" pid="+pid+" class="+WindowClass(h)+" process="+proc+" bounds="+r.Left+","+r.Top+","+r.Right+","+r.Bottom);
        }
        Record((final?"at-native-quit-signal ":"")+"manager="+manager.ToInt64()+" upper="+string.Join(" | ",windows));
    }
    public string[] Finish(bool atObstruction) {
        Dispose();
        if(atObstruction) Observe(true);
        lock(rows) return rows.ToArray();
    }
    public void Dispose() { stopping=true; worker.GetAwaiter().GetResult(); }
}
