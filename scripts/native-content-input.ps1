param([string]$Spec, [switch]$CompileOnly)
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$refs = @((Get-ChildItem -LiteralPath (Join-Path $PSHOME 'ref') -Filter '*.dll').FullName) + @('System.Drawing.Common.dll','System.Private.Windows.GdiPlus.dll','System.Private.Windows.Core.dll' | ForEach-Object { Join-Path $PSHOME $_ })
Add-Type -ReferencedAssemblies $refs -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
public sealed class NativeVisualInput : IDisposable {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int l,t,r,b; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int x,y; public POINT(int a,int b){x=a;y=b;} }
  [StructLayout(LayoutKind.Sequential)] struct LASTINPUT { public uint size,time; }
  [StructLayout(LayoutKind.Sequential)] struct GUI { public uint size,flags; public IntPtr active,focus,capture,menu,move,caret; public RECT rectangle; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSE { public int x,y; public uint data,flags,time; public UIntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEY { public ushort vk,scan; public uint flags,time; public UIntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSE mouse; [FieldOffset(0)] public KEY key; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION value; }
  [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr window; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public POINT point; public uint reserved; }
  delegate bool EnumWindow(IntPtr handle,IntPtr parameter);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindow callback,IntPtr parameter);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr handle);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr handle);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr handle,out uint pid);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr handle,StringBuilder value,int size);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr handle,StringBuilder value,int size);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr handle);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll",SetLastError=true)] static extern bool AttachThreadInput(uint from,uint to,bool attach);
  [DllImport("user32.dll")] static extern bool PeekMessageW(out MSG message,IntPtr window,uint first,uint last,uint remove);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr handle,uint command);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr handle,uint flags);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr handle,out RECT value);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr handle,out RECT value);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr handle,ref POINT point);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr handle,IntPtr insertAfter,int x,int y,int width,int height,uint flags);
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr handle);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int value);
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUT value);
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread,ref GUI value);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll",SetLastError=true)] static extern uint SendInput(uint count,INPUT[] values,int size);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool QueryFullProcessImageName(IntPtr process,uint flags,StringBuilder path,ref uint size);
  [DllImport("dwmapi.dll")] static extern int DwmFlush();
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr handle,uint attribute,out uint value,uint size);
  [DllImport("dwmapi.dll",EntryPoint="DwmGetWindowAttribute")] static extern int DwmGetFrameBounds(IntPtr handle,uint attribute,out RECT value,uint size);
  readonly Process process; readonly string created,image,root; readonly IntPtr window; readonly RECT rectangle,captureRectangle; readonly uint dpi;
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT point);
  sealed class ObscuredRegion : InvalidOperationException {
    public readonly object Evidence;
    public ObscuredRegion(object evidence) : base("Another visible window overlaps a frozen ROI. No reference or match was accepted.") {
      Evidence=evidence;
    }
  }
  uint inputTick; int parks, discardedOrBlockedCaptures;
  bool foregroundPrepared;
  public NativeVisualInput(int pid,string creation,string executable,string directory,int[] frozenBounds) {
    if(SetThreadDpiAwarenessContext(new IntPtr(-4))==IntPtr.Zero)throw new InvalidOperationException("Per-monitor DPI observation is unavailable.");
    process=Process.GetProcessById(pid);created=creation;image=Path.GetFullPath(executable);root=Path.GetFullPath(directory);
    if(!root.StartsWith(@"D:\03_github_projects\Agent_Management\Agent_Resource_Manager\validation\manager-data\native-visual-",StringComparison.OrdinalIgnoreCase))throw new InvalidOperationException("Visual files require the exact generated validation root.");
    CheckProcess();inputTick=ReadInputTick();IntPtr found=IntPtr.Zero;int matches=0;
    EnumWindows((handle,unused)=>{uint owner;GetWindowThreadProcessId(handle,out owner);if(owner!=(uint)pid||!IsWindowVisible(handle))return true;var title=new StringBuilder(256);var name=new StringBuilder(256);GetWindowText(handle,title,256);GetClassName(handle,name,256);if(title.ToString()=="Agent Resource Manager"&&name.ToString()=="Tauri Window"){found=handle;matches++;}return true;},IntPtr.Zero);
    if(matches!=1||IsIconic(found))throw new InvalidOperationException("One visible, restored owned Tauri window is required.");
    window=found;
    if(frozenBounds!=null) {
      if(frozenBounds.Length!=4||frozenBounds[2]<600||frozenBounds[3]<400)
        throw new InvalidOperationException("The predetermined reference frame is invalid.");
      if(ReadInputTick()!=inputTick)throw new InvalidOperationException("Input changed before owned frame preparation.");
      if(!SetWindowPos(window,IntPtr.Zero,frozenBounds[0],frozenBounds[1],frozenBounds[2],frozenBounds[3],4|16|512))
        throw new InvalidOperationException("The exact owned reference frame could not be prepared.");
    }
    if(!GetWindowRect(window,out rectangle))throw new InvalidOperationException("Owned bounds unavailable.");
    if(frozenBounds!=null&&(rectangle.l!=frozenBounds[0]||rectangle.t!=frozenBounds[1]||rectangle.r-rectangle.l!=frozenBounds[2]||rectangle.b-rectangle.t!=frozenBounds[3]))
      throw new InvalidOperationException("Windows did not retain the predetermined reference frame.");
    dpi=GetDpiForWindow(window);
    if(dpi==0)throw new InvalidOperationException("Owned DPI unavailable.");
    Paint();
    captureRectangle=CaptureRectangle();
    if(ReadInputTick()!=inputTick)throw new InvalidOperationException("Input changed during owned window preparation.");
  }
  RECT CaptureRectangle() {
    // GetWindowRect includes hit-testable invisible resize borders. Capture only visible client pixels.
    const uint extendedFrameBounds=9;
    if(!GetClientRect(window,out RECT client)||
       DwmGetFrameBounds(window,extendedFrameBounds,out RECT visible,(uint)Marshal.SizeOf(typeof(RECT)))!=0)
      throw new InvalidOperationException("Visible owned client geometry is unavailable.");
    var first=new POINT(client.l,client.t);
    var last=new POINT(client.r,client.b);
    if(!ClientToScreen(window,ref first)||!ClientToScreen(window,ref last))
      throw new InvalidOperationException("Owned client geometry could not be mapped to screen pixels.");
    var result=new RECT {
      l=Math.Max(rectangle.l,Math.Max(visible.l,first.x)), t=Math.Max(rectangle.t,Math.Max(visible.t,first.y)),
      r=Math.Min(rectangle.r,Math.Min(visible.r,last.x)), b=Math.Min(rectangle.b,Math.Min(visible.b,last.y))
    };
    if(result.r-result.l<2||result.b-result.t<2)
      throw new InvalidOperationException("The exact owned window has no visible capture area.");
    return result;
  }
  static uint ReadInputTick(){var value=new LASTINPUT{size=(uint)Marshal.SizeOf(typeof(LASTINPUT))};if(!GetLastInputInfo(ref value))throw new InvalidOperationException("Input observation unavailable.");return value.time;}
  void CheckProcess(){process.Refresh();if(process.HasExited||process.StartTime.ToUniversalTime().ToFileTimeUtc().ToString()!=created)throw new InvalidOperationException("Owned process identity changed.");var path=new StringBuilder(32768);uint size=(uint)path.Capacity;if(!QueryFullProcessImageName(process.Handle,0,path,ref size)||!String.Equals(Path.GetFullPath(path.ToString()),image,StringComparison.OrdinalIgnoreCase))throw new InvalidOperationException("Owned executable changed.");}
  void Guard(bool requireForeground=true) {
    CheckProcess();
    uint owner;
    GetWindowThreadProcessId(window,out owner);
    RECT current;
    if(owner!=(uint)process.Id||!IsWindowVisible(window)||IsIconic(window)||!GetWindowRect(window,out current)||
       current.l!=rectangle.l||current.t!=rectangle.t||current.r!=rectangle.r||current.b!=rectangle.b||GetDpiForWindow(window)!=dpi)
      throw new InvalidOperationException("Owned window, position, size or DPI changed.");
    if(requireForeground&&GetAncestor(GetForegroundWindow(),2)!=window)
      throw new InvalidOperationException("Foreground changed. No further visual input was sent.");
    if(ReadInputTick()!=inputTick)
      throw new InvalidOperationException("Desktop input changed. Its baseline was not reset.");
  }
  public object PrepareForeground() {
    Guard(false);
    if(foregroundPrepared)throw new InvalidOperationException("Foreground preparation is permitted once, before operations.");
    foregroundPrepared=true;
    bool attached=false;
    uint currentThread=GetCurrentThreadId(),foregroundPid;
    IntPtr foregroundBefore=GetForegroundWindow();
    uint foregroundThread=GetWindowThreadProcessId(foregroundBefore,out foregroundPid);
    try {
      if(GetAncestor(foregroundBefore,2)!=window) {
        if(foregroundBefore==IntPtr.Zero||foregroundThread==0)
          throw new InvalidOperationException("The current foreground input thread is unavailable. No activation was attempted.");
        Guard(false);
        if(GetForegroundWindow()!=foregroundBefore)
          throw new InvalidOperationException("Foreground changed before input-queue preparation. No activation was attempted.");
        if(foregroundThread!=currentThread) {
          MSG message;
          // PM_NOREMOVE initializes this caller's queue without consuming messages.
          PeekMessageW(out message,IntPtr.Zero,0,0,0);
          Guard(false);
          if(GetForegroundWindow()!=foregroundBefore)
            throw new InvalidOperationException("Foreground changed before temporary queue attachment. No activation was attempted.");
          attached=AttachThreadInput(currentThread,foregroundThread,true);
          if(!attached)
            throw new InvalidOperationException("Temporary input-queue attachment failed: "+Marshal.GetLastWin32Error()+". No activation was attempted.");
          Guard(false);
        }
        if(GetForegroundWindow()!=foregroundBefore&&GetAncestor(GetForegroundWindow(),2)!=window)
          throw new InvalidOperationException("Foreground changed during temporary queue preparation. No activation was attempted.");
        Guard(false);
        if(GetAncestor(GetForegroundWindow(),2)!=window) {
          SetForegroundWindow(window);
          Guard(false);
        }
      }
    } finally {
      // Detach even when an ownership or input guard failed during preparation.
      if(attached) {
        if(!AttachThreadInput(currentThread,foregroundThread,false))
          throw new InvalidOperationException("Foreground preparation could not detach its input queue: "+Marshal.GetLastWin32Error());
        Guard(false);
      }
    }
    var wait=Stopwatch.StartNew();
    while(GetAncestor(GetForegroundWindow(),2)!=window) {
      Guard(false);
      IntPtr currentForeground=GetForegroundWindow();
      if(currentForeground!=foregroundBefore&&GetAncestor(currentForeground,2)!=window)
        throw new InvalidOperationException("Another window became foreground after the single activation attempt.");
      if(wait.ElapsedMilliseconds>=15000)
        throw new InvalidOperationException("The owned window did not become foreground after one prepared activation attempt.");
      System.Threading.Thread.Sleep(10);
    }
    Guard();
    return Identity();
  }
  public object Identity(){CheckProcess();return new{pid=process.Id,creationFileTime=created,windowHandle=window.ToInt64(),left=rectangle.l,top=rectangle.t,width=rectangle.r-rectangle.l,height=rectangle.b-rectangle.t,dpi=dpi,captureBounds=new[]{captureRectangle.l-rectangle.l,captureRectangle.t-rectangle.t,captureRectangle.r-captureRectangle.l,captureRectangle.b-captureRectangle.t},lastInputTick=inputTick,pointerParks=parks,discardedOrBlockedCaptures=discardedOrBlockedCaptures,foreground=GetAncestor(GetForegroundWindow(),2)==window};}
  public object Observe(){Guard();return Identity();}
  void Paint(){if(DwmFlush()!=0||DwmFlush()!=0)throw new InvalidOperationException("Desktop composition failed.");}
  void Send(INPUT[] values,bool paint=true) {
    Guard();
    foreach(int key in new[]{16,17,18,91,92})
      if((GetAsyncKeyState(key)&0x8000)!=0)
        throw new InvalidOperationException("A modifier key is already pressed. No input was sent.");
    if(SendInput((uint)values.Length,values,Marshal.SizeOf(typeof(INPUT)))!=(uint)values.Length)
      throw new InvalidOperationException("Native input did not complete.");
    inputTick=ReadInputTick();
    if(paint)Paint();
    Guard();
  }
  static INPUT Key(ushort vk,bool up=false){return new INPUT{type=1,value=new UNION{key=new KEY{vk=vk,flags=up?2u:0u}}};}
  MOUSE PointMovement(int x,int y) {
    Guard();
    if(x<0||y<0||x>=rectangle.r-rectangle.l||y>=rectangle.b-rectangle.t||
       GetAncestor(WindowFromPoint(new POINT(rectangle.l+x,rectangle.t+y)),2)!=window)
      throw new InvalidOperationException("Frozen click is outside the hit-testable owned window.");
    int left=GetSystemMetrics(76),top=GetSystemMetrics(77),width=GetSystemMetrics(78),height=GetSystemMetrics(79);
    return new MOUSE {
      x=(rectangle.l+x-left)*65535/Math.Max(1,width-1),
      y=(rectangle.t+y-top)*65535/Math.Max(1,height-1),
      flags=0x0001u|0x8000u|0x4000u
    };
  }
  // Blank space on the reviewed tab strip: within the visible client, outside every pinned control.
  public object Park() {
    const int x=480,y=61;
    if(rectangle.r-rectangle.l!=960 || rectangle.b-rectangle.t!=650 || dpi!=96)
      throw new InvalidOperationException("The reviewed pointer parking coordinates require the exact reference frame.");
    Unobscured(new[]{x-2,y-2,4,4});
    MoveOnly(x,y);
    if(!GetCursorPos(out POINT point)||Math.Abs(point.x-(x+rectangle.l))>1||Math.Abs(point.y-(y+rectangle.t))>1||GetAncestor(WindowFromPoint(point),2)!=window)
      throw new InvalidOperationException("The pointer did not reach the reviewed, owned parking area.");
    parks++;
    return new{parked=true,x=x,y=y,count=parks};
  }
  void MoveOnly(int x,int y) {Send(new[]{new INPUT{type=0,value=new UNION{mouse=PointMovement(x,y)}}});}
  public object PilotHoverThenPark(int x,int y) {
    if(x!=276 || y!=61)throw new InvalidOperationException("Pilot hover requires the reviewed document tab.");
    MoveOnly(x,y);
    System.Threading.Thread.Sleep(1500);
    Guard();
    return Park();
  }
  public object Click(int x,int y) {
    Send(new[]{
      new INPUT{type=0,value=new UNION{mouse=PointMovement(x,y)}},
      new INPUT{type=0,value=new UNION{mouse=new MOUSE{flags=2}}},
      new INPUT{type=0,value=new UNION{mouse=new MOUSE{flags=4}}}
    });
    var parked=Park();return new{clicked=true,x=x,y=y,lastInputTick=inputTick,parked=parked};
  }
  public object ScrollLibrary(int x,int y,bool up) {
    SendWheel(x,y,up?1200:-1200); Park();
    return new{scrolledUp=up,x=x,y=y,lastInputTick=inputTick};
  }
  void SendWheel(int x,int y,int delta) {
    Send(new[]{
      new INPUT{type=0,value=new UNION{mouse=PointMovement(x,y)}},
      new INPUT{type=0,value=new UNION{mouse=new MOUSE{flags=0x0800u,data=unchecked((uint)delta)}}}
    });
  }
  public object ScrollDocument(int x,int y) {
    const int delta=-120;
    SendWheel(x,y,delta); Park();
    return new{wheelDelta=delta,x=x,y=y,lastInputTick=inputTick};
  }
  INPUT[] SearchKeys(string value) {
    if(value==null||value.Length!=15||!value.StartsWith("perf-skill-",StringComparison.Ordinal)||
       !Int32.TryParse(value.Substring(11),out int index)||index<0||index>65||value!="perf-skill-"+index.ToString("0000"))
      throw new InvalidOperationException("Only the frozen synthetic search values are allowed.");
    var keys=new System.Collections.Generic.List<INPUT>{Key(17),Key(65),Key(65,true),Key(17,true)};
    foreach(char character in value) {
      keys.Add(new INPUT{type=1,value=new UNION{key=new KEY{scan=character,flags=4}}});
      keys.Add(new INPUT{type=1,value=new UNION{key=new KEY{scan=character,flags=6}}});
    }
    return keys.ToArray();
  }
  void RequireOwnedKeyboardFocus() {
    var info=new GUI{size=(uint)Marshal.SizeOf(typeof(GUI))};
    if(!GetGUIThreadInfo(0,ref info)||info.focus==IntPtr.Zero||GetAncestor(info.focus,2)!=window)
      throw new InvalidOperationException("Actual keyboard focus is outside the owned window.");
  }
  public object Text(string value) {
    Guard();
    RequireOwnedKeyboardFocus();
    Send(SearchKeys(value));
    return new{typed=value,method="SendInput-Unicode-synthetic-search-only",imeEvidence=false,lastInputTick=inputTick};
  }
  void Box(int[] box){if(box==null||box.Length!=4||box[0]<0||box[1]<0||box[2]<2||box[3]<2||box[0]+box[2]>rectangle.r-rectangle.l||box[1]+box[3]>rectangle.b-rectangle.t||(long)box[2]*box[3]>2000000)throw new InvalidOperationException("Reference ROI is outside the fixed owned frame.");}
  string FilePath(string path) {
    path=Path.GetFullPath(path);
    if(!path.StartsWith(root+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase)||Path.GetExtension(path)!=".png")
      throw new InvalidOperationException("Only PNG files below the owned fixture are allowed.");
    for(string ancestor=File.Exists(path)?path:Path.GetDirectoryName(path);ancestor!=null;ancestor=Path.GetDirectoryName(ancestor))
      if((File.GetAttributes(ancestor)&FileAttributes.ReparsePoint)!=0)
        throw new InvalidOperationException("A capture path is a reparse point.");
    return path;
  }
  void Unobscured(int[] box) {
    Guard();Box(box);
    int left=rectangle.l+box[0],top=rectangle.t+box[1],right=left+box[2],bottom=top+box[3];
    RECT visible=CaptureRectangle();
    if(visible.l!=captureRectangle.l||visible.t!=captureRectangle.t||visible.r!=captureRectangle.r||visible.b!=captureRectangle.b||
       left<visible.l||top<visible.t||right>visible.r||bottom>visible.b)
      throw new InvalidOperationException("A frozen ROI is outside the unchanged visible client area.");
    int screenLeft=GetSystemMetrics(76),screenTop=GetSystemMetrics(77);
    if(left<screenLeft||top<screenTop||right>screenLeft+GetSystemMetrics(78)||bottom>screenTop+GetSystemMetrics(79))
      throw new InvalidOperationException("A frozen ROI is outside the current desktop.");
    for(IntPtr other=GetWindow(window,3);other!=IntPtr.Zero;other=GetWindow(other,3)) {
      if(!IsWindowVisible(other)||IsIconic(other))continue;
      uint cloaked;
      if(DwmGetWindowAttribute(other,14,out cloaked,4)==0&&cloaked!=0)continue;
      RECT bounds;
      if(!GetWindowRect(other,out bounds))throw new InvalidOperationException("An above-window obstruction could not be checked.");
      if(bounds.l<right&&bounds.r>left&&bounds.t<bottom&&bounds.b>top) {
        GetWindowThreadProcessId(other,out uint owner);
        var name=new StringBuilder(128);GetClassName(other,name,name.Capacity);
        throw new ObscuredRegion(new{managerOwned=(owner==(uint)process.Id),windowClass=name.ToString(),
          bounds=new[]{bounds.l-rectangle.l,bounds.t-rectangle.t,bounds.r-bounds.l,bounds.b-bounds.t}});
      }
    }
    foreach(POINT point in new[]{new POINT(left,top),new POINT(right-1,top),new POINT(left,bottom-1),new POINT(right-1,bottom-1),new POINT(left+box[2]/2,top+box[3]/2)})
      if(GetAncestor(WindowFromPoint(point),2)!=window)
        throw new InvalidOperationException("A frozen ROI is not hit-testable in the exact owned window.");
  }
  Bitmap Capture(int[] box) {
    var timer=Stopwatch.StartNew();
    while(true) {
      try {return CaptureOnce(box);}
      catch(ObscuredRegion) {
        // No obscured bitmap is returned. Wait, without issuing input, then attempt an entirely new capture.
        discardedOrBlockedCaptures++;Guard();
        if(timer.ElapsedMilliseconds>=1200)throw;
        System.Threading.Thread.Sleep(50);
      }
    }
  }
  Bitmap CaptureOnce(int[] box) {
    Unobscured(box);Paint();Unobscured(box);
    var bitmap=new Bitmap(box[2],box[3],PixelFormat.Format32bppArgb);
    try {
      using(var graphics=Graphics.FromImage(bitmap))
        graphics.CopyFromScreen(rectangle.l+box[0],rectangle.t+box[1],0,0,new Size(box[2],box[3]));
      Unobscured(box);
      return bitmap;
    } catch {bitmap.Dispose();throw;}
  }
  static byte[] Pixels(Bitmap bitmap) {
    var area=new Rectangle(0,0,bitmap.Width,bitmap.Height);
    var data=bitmap.LockBits(area,ImageLockMode.ReadOnly,PixelFormat.Format32bppArgb);
    try {
      var bytes=new byte[bitmap.Width*bitmap.Height*4];
      for(int row=0;row<bitmap.Height;row++)
        Marshal.Copy(IntPtr.Add(data.Scan0,row*data.Stride),bytes,row*bitmap.Width*4,bitmap.Width*4);
      for(int index=3;index<bytes.Length;index+=4)bytes[index]=255;
      return bytes;
    } finally {bitmap.UnlockBits(data);}
  }
  public static int DifferingPixelBytes(byte[] left,byte[] right) {
    if(left==null||right==null||left.Length!=right.Length||left.Length%4!=0)
      throw new ArgumentException("Pixel buffers require equal BGRA dimensions.");
    int differences=0;
    for(int index=0;index<left.Length;index++)
      if(index%4!=3&&left[index]!=right[index])differences++;
    return differences;
  }
  void RequireMotionRunner() {
    if(Environment.GetEnvironmentVariable("GITHUB_ACTIONS")!="true"||
       Environment.GetEnvironmentVariable("RUNNER_ENVIRONMENT")!="github-hosted"||
       Environment.GetEnvironmentVariable("GITHUB_REPOSITORY")!="Zerozero05/Agent_Resource_Manager"||
       !Path.GetFileName(root).StartsWith("native-visual-motion-8ea6521",StringComparison.Ordinal))
      throw new InvalidOperationException("This probe is only for the isolated hosted motion fixture.");
    Guard();
  }
  public object PaletteKey(bool open) {
    RequireMotionRunner();
    Send(open ? new[]{Key(17),Key(75),Key(75,true),Key(17,true)} : new[]{Key(27),Key(27,true)});
    return new{open,inputTick};
  }
  [StructLayout(LayoutKind.Sequential)]
  struct MotionBitmapInfo {
    public uint size;
    public int width, height;
    public ushort planes, bits;
    public uint compression, imageSize;
    public int xPixelsPerMeter, yPixelsPerMeter;
    public uint colours, importantColours;
  }
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr window);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr window,IntPtr dc);
  [DllImport("gdi32.dll",SetLastError=true)] static extern IntPtr CreateCompatibleDC(IntPtr source);
  [DllImport("gdi32.dll",SetLastError=true)] static extern IntPtr CreateDIBSection(IntPtr dc,ref MotionBitmapInfo info,uint usage,out IntPtr pixels,IntPtr section,uint offset);
  [DllImport("gdi32.dll",SetLastError=true)] static extern IntPtr SelectObject(IntPtr dc,IntPtr value);
  [DllImport("gdi32.dll",SetLastError=true)] static extern bool BitBlt(IntPtr dest,int x,int y,int width,int height,IntPtr source,int left,int top,uint operation);
  [DllImport("gdi32.dll")] static extern bool GdiFlush();
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr value);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern Microsoft.Win32.SafeHandles.SafeWaitHandle CreateWaitableTimerExW(IntPtr attributes,string name,uint flags,uint access);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetWaitableTimer(Microsoft.Win32.SafeHandles.SafeWaitHandle timer,ref long due,int period,IntPtr completion,IntPtr argument,bool resume);
  [DllImport("kernel32.dll",SetLastError=true)] static extern uint WaitForSingleObject(Microsoft.Win32.SafeHandles.SafeWaitHandle timer,uint waitMs);

  sealed class MotionSampler : IDisposable {
    readonly int left, top, width, height;
    IntPtr source, destination, surface, oldSurface, pixels;
    public MotionSampler(int left,int top,int width,int height) {
      this.left=left; this.top=top; this.width=width; this.height=height;
      try {
        source=GetDC(IntPtr.Zero);
        if(source==IntPtr.Zero)throw new InvalidOperationException("The desktop device context is unavailable.");
        destination=CreateCompatibleDC(source);
        if(destination==IntPtr.Zero)throw new InvalidOperationException("The motion capture context is unavailable.");
        var info=new MotionBitmapInfo { size=(uint)Marshal.SizeOf<MotionBitmapInfo>(),width=width,height=-height,planes=1,bits=32 };
        surface=CreateDIBSection(destination,ref info,0,out pixels,IntPtr.Zero,0);
        if(surface==IntPtr.Zero||pixels==IntPtr.Zero)throw new InvalidOperationException("The motion pixel buffer is unavailable.");
        oldSurface=SelectObject(destination,surface);
        if(oldSurface==IntPtr.Zero||oldSurface==new IntPtr(-1))throw new InvalidOperationException("The motion pixel buffer could not be selected.");
      } catch { Dispose(); throw; }
    }
    public void Read(byte[] data) {
      const uint sourceCopy=0x00cc0020;
      if(!BitBlt(destination,0,0,width,height,source,left,top,sourceCopy)||!GdiFlush())
        throw new InvalidOperationException("Physical desktop pixels could not be copied.");
      Marshal.Copy(pixels,data,0,data.Length);
    }
    public void Dispose() {
      if(oldSurface!=IntPtr.Zero&&oldSurface!=new IntPtr(-1))SelectObject(destination,oldSurface);
      if(surface!=IntPtr.Zero)DeleteObject(surface);
      if(destination!=IntPtr.Zero)DeleteDC(destination);
      if(source!=IntPtr.Zero)ReleaseDC(IntPtr.Zero,source);
    }
  }
  void SaveMotionFrame(string label,int index,byte[] data,int width,int height) {
    using(var bitmap=new Bitmap(width,height,PixelFormat.Format32bppArgb)) {
      var locked=bitmap.LockBits(new Rectangle(0,0,width,height),ImageLockMode.WriteOnly,PixelFormat.Format32bppArgb);
      try {
        for(int row=0;row<height;row++)
          Marshal.Copy(data,row*width*4,IntPtr.Add(locked.Scan0,row*locked.Stride),width*4);
      } finally { bitmap.UnlockBits(locked); }
      using(var output=new FileStream(FilePath(Path.Combine(root,label+"-frame-"+index+".png")),FileMode.CreateNew,FileAccess.Write,FileShare.None))
        bitmap.Save(output,ImageFormat.Png);
    }
  }
  public object MotionFrames(string label,int[] box,int interruptAfterMs) {
    RequireMotionRunner();
    if(!System.Text.RegularExpressions.Regex.IsMatch(label??"","^[a-z0-9-]{1,50}$")||
       (interruptAfterMs!=0&&interruptAfterMs!=78))
      throw new ArgumentException("Expected a fixed motion probe and artifact label.");
    Box(box);
    if(box[2]*box[3]>35000)throw new ArgumentException("Motion sampling uses only a small visible crop.");
    const int maxFrames=86;
    const double minimumIntervalMs=8;
    const uint highResolution=2, synchronizeWithModifyState=0x00100002;
    var buffers=new byte[maxFrames][];
    for(int index=0;index<maxFrames;index++)buffers[index]=new byte[box[2]*box[3]*4];
    var frames=new System.Collections.Generic.List<(double before,double copyStarted,double copyFinished,double after)>(maxFrames);
    double startInput=-1, interruptInput=-1;
    Unobscured(box);
    using(var sampler=new MotionSampler(rectangle.l+box[0],rectangle.t+box[1],box[2],box[3]))
    using(var timer=CreateWaitableTimerExW(IntPtr.Zero,null,highResolution,synchronizeWithModifyState)) {
      if(timer.IsInvalid)throw new InvalidOperationException("High-resolution motion pacing is unavailable.");
      sampler.Read(buffers[0]);
      Unobscured(box);
      var clock=Stopwatch.StartNew();
      while(clock.Elapsed.TotalMilliseconds<450&&frames.Count<maxFrames) {
        double before=clock.Elapsed.TotalMilliseconds;
        if(startInput<0&&before>=38) {
          startInput=before;
          Send(new[]{Key(17),Key(75),Key(75,true),Key(17,true)},false);
          before=clock.Elapsed.TotalMilliseconds;
        }
        if(interruptAfterMs>0&&startInput>=0&&interruptInput<0&&before-startInput>=interruptAfterMs) {
          interruptInput=before;
          Send(new[]{Key(27),Key(27,true)},false);
          before=clock.Elapsed.TotalMilliseconds;
        }
        Unobscured(box);
        double copyStarted=clock.Elapsed.TotalMilliseconds;
        sampler.Read(buffers[frames.Count]);
        double copyFinished=clock.Elapsed.TotalMilliseconds;
        Unobscured(box);
        frames.Add((before,copyStarted,copyFinished,clock.Elapsed.TotalMilliseconds));
        double remaining=minimumIntervalMs-(clock.Elapsed.TotalMilliseconds-before);
        if(remaining>0) {
          long due=-Math.Max(1,(long)(remaining*10000));
          if(!SetWaitableTimer(timer,ref due,0,IntPtr.Zero,IntPtr.Zero,false)||WaitForSingleObject(timer,50)!=0)
            throw new InvalidOperationException("High-resolution motion pacing did not complete.");
        }
      }
    }
    if(startInput<0||frames.Count<8||(interruptAfterMs>0&&interruptInput<0))
      throw new InvalidOperationException("The bounded native sample did not reach its scheduled input.");
    var saved=new System.Collections.Generic.HashSet<string>();
    var record=new System.Collections.Generic.List<object>();
    for(int index=0;index<frames.Count;index++) {
      byte[] data=buffers[index];
      for(int alpha=3;alpha<data.Length;alpha+=4)data[alpha]=255;
      string hash=Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant();
      string file=null;
      if((saved.Count<8&&saved.Add(hash))||index==frames.Count-1) {
        SaveMotionFrame(label,index,data,box[2],box[3]);
        file=label+"-frame-"+index+".png";
      }
      var frame=frames[index];
      record.Add(new{index,startMs=frame.before-startInput,endMs=frame.after-startInput,
        copyStartMs=frame.copyStarted-startInput,copyEndMs=frame.copyFinished-startInput,pixelSha256=hash,file});
    }
    return new{box,frames=record,interruptInputMs=interruptInput<0?-1:interruptInput-startInput,inputTick};
  }
  string SearchSignal(int sequence) {
    if(sequence<1||sequence>560)throw new ArgumentException("Expected an isolated search sequence index.");
    return @"Local\ARM-SyntheticSearch-"+process.Id+"-"+sequence;
  }
  static string PixelHash(byte[] bytes) {
    for(int index=3;index<bytes.Length;index+=4)bytes[index]=255;
    return Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
  }
  public object SearchScreen(string value,int sequence,int[] box,string expectedHash) {
    if(Environment.GetEnvironmentVariable("GITHUB_ACTIONS")!="true"||
       Environment.GetEnvironmentVariable("RUNNER_ENVIRONMENT")!="github-hosted"||
       Environment.GetEnvironmentVariable("GITHUB_REPOSITORY")!="Zerozero05/Agent_Resource_Manager"||
       Environment.GetEnvironmentVariable("GITHUB_REF_NAME")!="codex/qa-download-final-150-20261204"||
       Path.GetFileName(root)!=Environment.GetEnvironmentVariable("ARM_NATIVE_NETWORK_LOAD")||
       (Path.GetFileName(root)!="download"&&Path.GetFileName(root)!="update")||
       Path.GetFileName(Path.GetDirectoryName(root))!="native-visual-network-timeline-20261204"||
       !System.Text.RegularExpressions.Regex.IsMatch(value??"","^perf-skill-00(0[89]|1[0-5])$")||
       !System.Text.RegularExpressions.Regex.IsMatch(expectedHash??"","^[a-f0-9]{64}$"))
      throw new ArgumentException("Expected the exact hosted search fixture and calibrated frame.");
    Guard();
    Box(box);
    if((long)box[2]*box[3]>180000)throw new ArgumentException("The complete search result region exceeds its bound.");
    var keys=SearchKeys(value);
    var buffer=new byte[box[2]*box[3]*4];
    byte[] firstPixels=null;
    string baselineHash;
    var frames=new System.Collections.Generic.List<object>(256);
    long dispatchQpc,dispatchUtcMs,dispatchReturnedQpc,firstMatchQpc=0,confirmedQpc=0,confirmedUtcMs=0;
    using(var sampler=new MotionSampler(rectangle.l+box[0],rectangle.t+box[1],box[2],box[3]))
    using(var gate=new System.Threading.EventWaitHandle(false,System.Threading.EventResetMode.ManualReset,SearchSignal(sequence))) {
      Unobscured(box);
      sampler.Read(buffer);
      Unobscured(box);
      baselineHash=PixelHash(buffer);
      if(baselineHash==expectedHash)throw new InvalidOperationException("The target result is already on screen.");
      if(!gate.WaitOne(4000))throw new InvalidOperationException("The native search observer never confirmed readiness. No keyboard input was sent.");
      Unobscured(box);
      RequireOwnedKeyboardFocus();
      dispatchUtcMs=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
      dispatchQpc=Stopwatch.GetTimestamp();
      Send(keys,false);
      dispatchReturnedQpc=Stopwatch.GetTimestamp();
      long deadline=dispatchQpc+Stopwatch.Frequency*1100/1000;
      while(Stopwatch.GetTimestamp()<deadline && frames.Count<256) {
        Unobscured(box);
        long start=Stopwatch.GetTimestamp();
        sampler.Read(buffer);
        long end=Stopwatch.GetTimestamp();
        Unobscured(box);
        string hash=PixelHash(buffer);
        frames.Add(new{startQpc=start,endQpc=end,pixelSha256=hash});
        if(hash==expectedHash) {
          if(firstMatchQpc>0) {confirmedQpc=end;confirmedUtcMs=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();break;}
          firstMatchQpc=end;
          firstPixels=(byte[])buffer.Clone();
        } else {
          firstMatchQpc=0;
          firstPixels=null;
        }
        if((Stopwatch.GetTimestamp()-start)*1000/Stopwatch.Frequency<6)System.Threading.Thread.Sleep(1);
      }
    }
    string label="search-observed-"+sequence;
    if(confirmedQpc>0)SaveMotionFrame(label,0,firstPixels,box[2],box[3]);
    else SaveMotionFrame(label,0,buffer,box[2],box[3]);
    return new{input=value,sequence,box,frequency=Stopwatch.Frequency,dispatchUtcMs,dispatchQpc,dispatchReturnedQpc,
      baselineHash,expectedHash,firstMatchQpc,confirmedQpc,confirmedUtcMs,frames,
      artwork=label+"-frame-0.png",matched=confirmedQpc>0};
  }

  void RequireInteractionFixture(string action) {
    string category=Environment.GetEnvironmentVariable("ARM_NATIVE_NETWORK_LOAD");
    bool allowed=(category=="download"||category=="update") &&
      (action=="filter-all"||action=="filter-github"||action=="tab-home"||action=="tab-document"||action=="document");
    if(!allowed||Environment.GetEnvironmentVariable("GITHUB_ACTIONS")!="true"||
       Environment.GetEnvironmentVariable("RUNNER_ENVIRONMENT")!="github-hosted"||
       Environment.GetEnvironmentVariable("GITHUB_REPOSITORY")!="Zerozero05/Agent_Resource_Manager"||
       Environment.GetEnvironmentVariable("GITHUB_REF_NAME")!="codex/qa-download-final-150-20261204"||
       Path.GetFileName(root)!=category||Path.GetFileName(Path.GetDirectoryName(root))!="native-visual-network-timeline-20261204")
      throw new ArgumentException("Expected the exact hosted click fixture.");
  }
  public bool ReadInteractionUnobscured(string action,int[] box) {
    RequireInteractionFixture(action);
    try { Unobscured(box); return true; }
    catch(ObscuredRegion) { return false; }
  }
  INPUT[] InteractionClickInput(int x,int y) {
    return new[]{new INPUT{type=0,value=new UNION{mouse=PointMovement(x,y)}},
      new INPUT{type=0,value=new UNION{mouse=new MOUSE{flags=2}}},
      new INPUT{type=0,value=new UNION{mouse=new MOUSE{flags=4}}}};
  }
  public object ClickInteractionReference(string action,int x,int y) {
    RequireInteractionFixture(action); Unobscured(new[]{x-1,y-1,3,3});
    Send(InteractionClickInput(x,y)); return new{action,x,y,clicked=true};
  }
  public object ClickInteractionScreen(string action,int x,int y,int sequence,int[] box,string expectedHash) {
    RequireInteractionFixture(action);
    if(sequence<1||sequence>560||!System.Text.RegularExpressions.Regex.IsMatch(expectedHash??"","^[a-f0-9]{64}$"))
      throw new ArgumentException("Expected one fixed interaction and captured target.");
    Guard(); Box(box);
    if((long)box[2]*box[3]>195000)throw new ArgumentException("The complete interaction region exceeds its bound.");
    var buffer=new byte[box[2]*box[3]*4];
    byte[] firstPixels=null;
    string baselineHash;
    var frames=new System.Collections.Generic.List<object>(256);
    long dispatchQpc,dispatchUtcMs,dispatchReturnedQpc,firstMatchQpc=0,confirmedQpc=0,confirmedUtcMs=0;
    using(var sampler=new MotionSampler(rectangle.l+box[0],rectangle.t+box[1],box[2],box[3]))
    using(var gate=new System.Threading.EventWaitHandle(false,System.Threading.EventResetMode.ManualReset,@"Local\ARM-SyntheticInteraction-"+process.Id+"-"+sequence)) {
      Unobscured(box);
      sampler.Read(buffer);
      Unobscured(box);
      baselineHash=PixelHash(buffer);
      if(baselineHash==expectedHash)throw new InvalidOperationException("The target result is already on screen.");
      if(!gate.WaitOne(4000))throw new InvalidOperationException("The native click observer did not confirm the exact target. No click was sent.");
      Unobscured(box);
      Unobscured(new[]{x-1,y-1,3,3});
      var click=InteractionClickInput(x,y);
      dispatchUtcMs=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
      dispatchQpc=Stopwatch.GetTimestamp();
      Send(click,false);
      dispatchReturnedQpc=Stopwatch.GetTimestamp();
      long deadline=dispatchQpc+Stopwatch.Frequency*1100/1000;
      try {
        while(Stopwatch.GetTimestamp()<deadline && frames.Count<256) {
          Unobscured(box);
          long start=Stopwatch.GetTimestamp();
          sampler.Read(buffer);
          long end=Stopwatch.GetTimestamp();
          Unobscured(box);
          string hash=PixelHash(buffer);
          frames.Add(new{startQpc=start,endQpc=end,pixelSha256=hash});
          if(hash==expectedHash) {
            if(firstMatchQpc>0) {confirmedQpc=end;confirmedUtcMs=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();break;}
            firstMatchQpc=end;
            firstPixels=(byte[])buffer.Clone();
          } else {
            firstMatchQpc=0;
            firstPixels=null;
          }
          if((Stopwatch.GetTimestamp()-start)*1000/Stopwatch.Frequency<6)System.Threading.Thread.Sleep(1);
        }
      } catch (ObscuredRegion blocked) {
        return new{action,x,y,sequence,box,dispatchUtcMs,dispatchQpc,dispatchReturnedQpc,
          matched=false,obscured=true,obstruction=blocked.Evidence};
      }
    }
    string label="interaction-observed-"+sequence;
    if(confirmedQpc>0)SaveMotionFrame(label,0,firstPixels,box[2],box[3]);
    else SaveMotionFrame(label,0,buffer,box[2],box[3]);
    return new{action,x,y,sequence,box,frequency=Stopwatch.Frequency,dispatchUtcMs,dispatchQpc,dispatchReturnedQpc,
      baselineHash,expectedHash,firstMatchQpc,confirmedQpc,confirmedUtcMs,frames,
      artwork=label+"-frame-0.png",matched=confirmedQpc>0};
  }

  public object Save(string path,int[] box){path=FilePath(path);using(var bitmap=Capture(box))using(var output=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None)){bitmap.Save(output,ImageFormat.Png);return new{saved=true,box=box,pixelSha256=Convert.ToHexString(SHA256.HashData(Pixels(bitmap))).ToLowerInvariant()};}}

  bool VisibleTableContent(byte[] left,byte[] right,string reference,int width) {
    int gy; int[] anchors;
    switch(reference) {
        case "fe16a81dfa8aa16e84a84fca969373eecff63a7667dd0d63951aa3c4f88a587d": gy=60; anchors=new int[]{61,65,62,65,66,65,61,66,445,64,446,65,447,67,438,69}; break;
        case "230f0168a58666d8462a991030a67cae4a89e29ecca359a57c4f0cce6adc046f": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "ef63eced8eba0e813a6e8720a0b7929af327417a262ab69bea1f8b0bcfdcb99a": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "3a8cc0b35d51376bbae3a3a32f9761bd95837817ff458c7756d5fb3dad770dbe": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "6587454fa95cdb3c57f8504f215084151ebf7b6ae0baa54f9b92b0c97fa619ec": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "83195a51c78791fae0d2142de947880d34cc00c395644de835f7c8b1d4baadd7": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "9018f78ec24f2f011a6f1e2cd6012337584ea9243d7c23536cc468acdaf1ff37": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "428fbab6f50e200396a311b8487a355c9d1fdb8e0343e15e2ec8393a82f44c34": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "02d8f833de30e0710643f582ecea09964c49280a9dc5b4033f765dd063319dcb": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "6244c1f094eb1987a9c1edee4778854046eab02da29905f010b06242f78da870": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "e1d0a1d0278e448c1f3c339c6328fa7fba431d0036b90bb764b4e409b10eb179": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "29e9ed3b144cdcad36916008587c7ec3651a51244d8d37c6a0f87306981edf83": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "bae5cf74177938d2575309d5ac00bdf93207fc4f40d9b3d4a0b3b008947aa3bb": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "086082de442675ef5febcd7143cc2caa75a7bd2883557b835442a32616b90a3e": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "f6540bb938032f765768e5d557be44ac2da9622eec88652d20a5d016a3bde3da": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "48a4b541f6ccf059482de500f9b1934dca4b99bf1ac9787fdca5a27b415574b1": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "62cb268cf251b70f04334ed0a9b983ef8355ffa051a5c7f2c6bf48fa80adb763": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "7beb14e3a406f1ede0f27a6496494aa2293cc2f03bf9b15f36596bfa88ba0a45": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "47c0f25bbee4ef7a0e9be5ad015fe99c66c988eb6cdad46dedb682ac2cf40c4b": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "6341015a1a1aac159c36c86f0ec43a04e5c257b104ca847c0a9ed2b06243615d": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "a6e78f2becb368cf11881ed04ee933e148f6f9d66c8e5f31abef79e97f739478": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "64c002822b4b2b9617341159202f9ef5748602474f93df827fd884490defbaae": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "99546448d61f82d385fe391bb714aaf281dd9922d1e5fe46bab5f9e4ce35f778": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "680d0686852a5272928e2da4860416c61e1ef50d65e6d2cc064c7ecfb42c49e7": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "c7fcbdddfa63e5e588586ed757f597e0994bc89c860d5290522f677aa938e86f": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "e716d51ed93b03416c4384f4b4a78e29f33563a441901120b03adaf59953e054": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "f25865072a0633ba4a522934c1b301129bd1c50e70157cc2caa5b9cf02686532": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "070bfb6e95548204ad9ac822c40662924306b0ff429b0485fa7a4aec6948a85f": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "be727f885ffc3d9e2f596a51f7ccb4c05cca03e54c616d96b3bc1916d1a93ebf": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "e50584bb68235874e8dcdebb82b2a8ba7497ced60223114ac0721bf21c2f0c7f": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "a9e11528e451a1400b60dda4038a8d4d57edd2992f7c96da62f7b1f2ef1ca6c1": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "7f99bce65c219b584085a5bbd0365e7cf0842f1f9a42c2866a82760223795dff": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "104377558c9c03dabba8476195ae22e6f50b4adc354a4bfd7e8f9db06dcd1d54": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "12227e9bc354510e900e063719f9620d42ec26f7901458cabdcda15a12cb217c": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "70df1e7d7862b96a34e2d6f77a5a711f2ab80c494e895c79e6b59387c866aa57": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "f05c0ec0bf091655305a3df4d110f6058b41a5eb954f9c79fe91e15053696b60": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "42deeb14619d97409e54181b7416f43779ac4e7d1773e3c53ecad8cdde92bc6d": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "7ff70f590c358976a118090485bbf9453defa79425b082dd6779ac440f9f9eb0": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "ec966ab6af09f9f50c0fc9f38b0cf77d17fcb7158c400b21fb187f9d0d867ba9": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "ea6d6d42978006d89e4fcdaf7c6ccc180a34fd92e711debe9bd804665958cf7a": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "1d0b237505d5bdcb482b71ed353b8aee7cabc67ce83ce7eedf8d7f63145e2eae": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "cc285b73d014b4a02195bda3dea90b9243d32fa6473da4be2a930c0b418bfa6f": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "6668b555dc8d8208450d7901802e9a09554e646ae5118e13ce21834f0a014c8c": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "b31cd5a0f56f12106b47f0422a3073b21869f52c8b5ff1de9eb26278578b9fe4": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "1c08bd60f66441e55567452724688e40f8dacad08992bc6dfc26419baa5807d4": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "377141d7d7da1f2af65bbb38f6a70aaefec177c4b04ce0c18fd12d6667fabbb5": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "17665b6b45298ae2fe13cfe64c224776f4d69f9a9b20e9e97a92607026b40970": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "4736d5a535897633bd3492ef906822032bb8ba131c9f5ae3a60447dfb32f5088": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "7f72c7e2dcb43fb8e4900321a068e3d4d7b60f9637a0c556f33911e42a9cc703": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "10f1ddfe37aaf64d2041658d352bcf90141697b1f47c0f3686b5d9ec942f103b": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "c499ae7566e0c5e3dcde7d1c2d894bf80785dfa7544ec2afd631a3bc79187d96": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "36c70174e1211a3a79b3f963186dbd1564a6dcfee3aaf844339e72835280bc1a": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "91144c3ba889877ee31704db108019d5fcbaaa2a0776f251502245c89c1ed677": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "47ccf58c7d95f246b392ea417e185ec6dfa72b75b8e7f25d0077f4f252dcaadf": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "5f0e8692c3a5dd15e288ce7cdfb1dbf9e1c7e6aa2f495f41e9d367c556078ccf": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "3f2c1d00437e36a02ab1c62560f13fabe8aa732ddec656a67a37081675eb88f2": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "4623403fc4813ab7c063182abea77105ac6f382c4d383231802bc926ce71a5ca": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "069c9af87c3a89bb8c99438104320efa7ce643be6c065fc006ded5a6b1e5c909": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "b351a9a412a3cfe258ff8aa13490ed72dae78f898e95c4583226237ee50ddd7d": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "1304cc3865056c332dce43d9a282c33893c526e49e1bce67c5c36c03f77939e6": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "e4e1c146ca0dd8d88e8ffb7010929708d5e33a7d4f9d4d1c9b26a68ffa42549f": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "ad195fd1b3f6417f2f9fc4afab72ec2389745a0a350936a626b6a99079bcbbcd": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "b6e700a39e000079c09473e470f2906a5d655105b679f2272ac6edbec689af44": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "c5ffd909d9723dad22587aab8dac2c316131d04e60becd4b24e91bb2ef4e951a": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "1bdc14cac3cb9cb4b50aa9c9734a6067b50fe1b2d7fc5d55b4f6fa6d0931d658": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "59b3c9c2d6b4a4131c574f96f3befe71dc1138c1334cc97190e41c82008bf8e2": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        case "5e99327ca7d61fd63b80c89be81609a43316491d32a0f42c20e3fc3d6d4fdb88": gy=59; anchors=new int[]{61,64,62,64,66,64,61,65,445,63,446,64,447,66,438,68}; break;
        default: return false;
    }
    for(int i=0;i<anchors.Length;i+=2) {
      int at=(anchors[i+1]*width+anchors[i])*4;
      for(int c=0;c<3;c++)if(left[at+c]!=right[at+c])return false;
    }
    for(int i=0;i<left.Length;i+=4){
      int pos=i/4,x=pos%width,y=pos/width;
      if(y>=gy && y<gy+23 && ((x>=56 && x<73)||(x>=438 && x<456)))continue;
      for(int c=0;c<3;c++)if(left[i+c]!=right[i+c])return false;
    }
    return true;
  }
  public object Match(string path,int[] box,string expectedHash) {
    path=FilePath(path);Box(box);
    using(var stream=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read)) {
      if(Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant()!=expectedHash)
        throw new InvalidOperationException("Frozen reference bytes changed.");
      stream.Position=0;
      using(var expected=new Bitmap(stream))using(var actual=Capture(box)) {
        if(expected.Width!=actual.Width||expected.Height!=actual.Height)
          throw new InvalidOperationException("Reference dimensions changed.");
        byte[] left=Pixels(expected),right=Pixels(actual);
        int differences=DifferingPixelBytes(left,right);
        return new{matched=differences==0,contentOnly=differences!=0 && VisibleTableContent(left,right,expectedHash,actual.Width),differingBytes=differences,pixelSha256=Convert.ToHexString(SHA256.HashData(right)).ToLowerInvariant(),lastInputTick=inputTick};
      }
    }
  }
  public object Sheet(string path,string[] names,string[] paths) {
    Guard();path=FilePath(path);
    if(names==null||paths==null||names.Length!=paths.Length||names.Length<1||names.Length>24)
      throw new ArgumentException("A visual review sheet requires one to twenty-four named source crops.");
    const int width=560,height=112;
    using(var sheet=new Bitmap(width*2,((names.Length+1)/2)*height))
    using(var graphics=Graphics.FromImage(sheet))
    using(var font=new Font("Segoe UI",11)) {
      graphics.Clear(Color.FromArgb(32,32,32));
      for(int index=0;index<paths.Length;index++) {
        int x=index%2*width,y=index/2*height;
        graphics.DrawString(names[index],font,Brushes.White,x+8,y+5);
        using(var image=new Bitmap(FilePath(paths[index]))) {
          double scale=Math.Min(1,Math.Min((width-16.0)/image.Width,(height-32.0)/image.Height));
          graphics.DrawImage(image,new Rectangle(x+8,y+30,(int)(image.Width*scale),(int)(image.Height*scale)));
        }
      }
      using(var stream=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None))sheet.Save(stream,ImageFormat.Png);
      return new{saved=true,reviewOnly=true,path=path};
    }
  }
  public void Dispose(){process.Dispose();}
}
'@
if ($CompileOnly) {
  if ([NativeVisualInput]::DifferingPixelBytes([byte[]]@(1,2,3,0),[byte[]]@(1,2,3,255)) -ne 0) {
    throw 'Alpha normalization changed an identical RGB pixel.'
  }
  if ([NativeVisualInput]::DifferingPixelBytes([byte[]]@(1,2,3,255),[byte[]]@(1,2,4,255)) -ne 1) {
    throw 'The exact pixel comparator missed a one-byte RGB change.'
  }
  $rejected=$false
  try { [void][NativeVisualInput]::DifferingPixelBytes([byte[]]@(1,2,3),[byte[]]@(1,2,3)) }
  catch { $rejected=$true }
  if (-not $rejected) { throw 'The comparator accepted an incomplete pixel buffer.' }
  @{compiled=$true;pixelComparatorCases=3;windowOperationsPerformed=$false;temporary=[IO.Path]::GetTempPath()}|ConvertTo-Json -Compress
  exit 0
}
$session=$null
try {
  $value=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Spec))|ConvertFrom-Json
  $session=[NativeVisualInput]::new([int]$value.pid,[string]$value.creationFileTime,[string]$value.executable,[string]$value.root,[int[]]$value.frame)
  @{event='ready';identity=$session.Identity()}|ConvertTo-Json -Depth 6 -Compress
  while($line=[Console]::ReadLine()) {
    $request=$null
    try {
      $request=$line|ConvertFrom-Json
      $result=switch($request.op) {
        'prepareForeground' {$session.PrepareForeground()}
        'identity' {$session.Observe()}
        'park' {$session.Park()}
        'pilotHoverThenPark' {$session.PilotHoverThenPark([int]$request.x,[int]$request.y)}
        'click' {$session.Click([int]$request.x,[int]$request.y)}
        'scrollLibrary' {
          if($request.up -isnot [bool]) {throw 'A frozen library scroll direction is required'}
          $session.ScrollLibrary([int]$request.x,[int]$request.y,[bool]$request.up)
        }
        'scrollDocument' {$session.ScrollDocument([int]$request.x,[int]$request.y)}
        'text' {$session.Text([string]$request.value)}
        'save' {$session.Save([string]$request.path,[int[]]$request.box)}
        'readInteractionUnobscured' {$session.ReadInteractionUnobscured([string]$request.action,[int[]]$request.box)}
        'clickInteractionReference' {$session.ClickInteractionReference([string]$request.action,[int]$request.x,[int]$request.y)}
        'clickInteractionScreen' {$session.ClickInteractionScreen([string]$request.action,[int]$request.x,[int]$request.y,[int]$request.sequence,[int[]]$request.box,[string]$request.hash)}
        'searchScreen' {$session.SearchScreen([string]$request.value,[int]$request.sequence,[int[]]$request.box,[string]$request.expectedHash)}
        'paletteKey' {
          if($request.open -isnot [bool]) {throw 'A fixed palette key action is required.'}
          $session.PaletteKey([bool]$request.open)
        }
        'motionFrames' {$session.MotionFrames([string]$request.label,[int[]]$request.box,[int]$request.interruptAfterMs)}
        'match' {$session.Match([string]$request.path,[int[]]$request.box,[string]$request.sha256)}
        'sheet' {$session.Sheet([string]$request.path,[string[]]$request.names,[string[]]$request.paths)}
        'finish' {$session.Identity();break}
        default {throw 'Unsupported visual operation'}
      }
      @{id=$request.id;ok=$true;value=$result}|ConvertTo-Json -Depth 8 -Compress
      if($request.op -eq 'finish'){break}
    } catch {
      @{id=$request.id;ok=$false;error=$_.Exception.GetBaseException().Message}|ConvertTo-Json -Compress
      break
    }
  }
} finally {if($session){$session.Dispose()}}
