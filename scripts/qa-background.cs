using System;
using System.Collections.Generic;
using System.Drawing;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;
using System.Web.Script.Serialization;

class FocusSink : Form {
    protected override bool ShowWithoutActivation {get{return true;}}
}
class BackgroundMotion {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint op);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
    [DllImport("user32.dll")] static extern void mouse_event(uint f, int x,int y,int d,UIntPtr e);
    static IntPtr hwnd;
    static AutomationElement root, check, search;
    static Rectangle rect;
    static FocusSink sink;
    static readonly Stopwatch clock=Stopwatch.StartNew();
    static readonly JavaScriptSerializer json=new JavaScriptSerializer();
    static void Assert(bool v,string msg){if(!v)throw new InvalidOperationException(msg);}
    static void Write(object value){Console.WriteLine(json.Serialize(value));Console.Out.Flush();}
    static AutomationElement Named(string name,ControlType type){
        var e=root.FindFirst(TreeScope.Descendants,new AndCondition(
            new PropertyCondition(AutomationElement.NameProperty,name),
            new PropertyCondition(AutomationElement.ControlTypeProperty,type)));
        Assert(e!=null,"Missing control: "+name);return e;
    }
    static Rectangle Bounds(AutomationElement e){
        var b=e.Current.BoundingRectangle;
        return Rectangle.FromLTRB((int)Math.Ceiling(b.Left),(int)Math.Ceiling(b.Top),(int)Math.Floor(b.Right),(int)Math.Floor(b.Bottom));
    }
    static Point Center(Rectangle r){return new Point(r.X+r.Width/2,r.Y+r.Height/2);}
    static void Click(Point pt,IntPtr owner){
        Assert(GetAncestor(WindowFromPoint(pt),2)==owner,"Test point is not owned");
        Assert(SetCursorPos(pt.X,pt.Y),"Cursor position rejected");mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);
        for(int i=0;i<12 && GetForegroundWindow()!=owner;i++){Application.DoEvents();Thread.Sleep(20);}
        Assert(GetForegroundWindow()==owner,"Foreground did not reach owned target");
    }
    static string Digest(Bitmap b,int left,int right){
        uint h=2166136261;unchecked{for(int y=4;y<b.Height-4;y++)for(int x=left;x<right;x++)h=(h^(uint)b.GetPixel(x,y).ToArgb())*16777619;}
        return h.ToString("x8");
    }
    static void Sample(string label,IntPtr owner){
        Application.DoEvents();Thread.Sleep(160);Assert(!check.Current.IsEnabled,"Check finished too early: "+label);
        var rows=new List<object>();var left=new HashSet<string>();var right=new HashSet<string>();
        for(int i=0;i<10;i++){
            Application.DoEvents();
            Assert(GetForegroundWindow()==owner && GetAncestor(WindowFromPoint(Center(rect)),2)==hwnd,"Ownership changed: "+label);
            using(var b=new Bitmap(rect.Width,rect.Height))using(var g=Graphics.FromImage(b)){
                g.CopyFromScreen(rect.Location,Point.Empty,rect.Size);
                string a=Digest(b,3,rect.Width*45/100),z=Digest(b,rect.Width*53/100,rect.Width-3);
                left.Add(a);right.Add(z);rows.Add(new {ms=clock.Elapsed.TotalMilliseconds,icon=a,text=z});
            }
            Thread.Sleep(51);
        }
        Assert(!check.Current.IsEnabled,"Check ended during "+label);
        Write(new {stage=label,foreground=owner.ToInt64(),iconValues=left.Count,textValues=right.Count,rows=rows});
    }
    [STAThread] static int Main(string[] args){
        try{
            Assert(Environment.GetEnvironmentVariable("RUNNER_ENVIRONMENT")=="github-hosted" && Environment.UserInteractive,"Hosted desktop required");SetProcessDPIAware();
            var manager=Process.GetProcessById(int.Parse(args[0]));hwnd=new IntPtr(long.Parse(args[1]));
            Assert(manager.MainWindowHandle==hwnd && manager.ProcessName=="agent-resource-manager","Application identity mismatch");
            root=AutomationElement.FromHandle(hwnd);
            check=Named("检查本地与 GitHub 变化",ControlType.Button);search=Named("搜索 Skill",ControlType.Edit);
            rect=Bounds(check);var r=Bounds(root);Assert(rect.Width>=40 && rect.Width<220 && rect.Height>=20 && rect.Height<100,"Unexpected check button bounds");
            sink=new FocusSink{ Text="ARM isolated focus target",StartPosition=FormStartPosition.Manual,FormBorderStyle=FormBorderStyle.FixedToolWindow,ShowInTaskbar=false,TopMost=true,Bounds=new Rectangle(r.Left+30,r.Top+(r.Height*3/4),140,75) };
            sink.Show();Application.DoEvents();
            Click(Center(Bounds(search)),hwnd);
            Assert(check.Current.IsEnabled && !rect.IntersectsWith(sink.Bounds),"Ready check control/region expected");Write(new{stage="ready",checkBox=rect.ToString(),app=hwnd.ToInt64(),focusTarget=sink.Handle.ToInt64()});
            Assert(Console.ReadLine()=="start","Check start missing");
            ((InvokePattern)check.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
            for(int i=0;i<30&&check.Current.IsEnabled;i++){Application.DoEvents();Thread.Sleep(15);} Assert(!check.Current.IsEnabled,"No running check button state");
            Sample("foreground-before",hwnd);
            Click(Center(sink.RectangleToScreen(sink.ClientRectangle)),sink.Handle);Sample("background",sink.Handle);
            Click(Center(Bounds(search)),hwnd);Sample("foreground-after",hwnd);
            Write(new{stage="sampled"});return 0;
        }catch(Exception e){Write(new{stage="error",message=e.ToString()});return 1;}
        finally{if(sink!=null)sink.Dispose();}
    }
}
