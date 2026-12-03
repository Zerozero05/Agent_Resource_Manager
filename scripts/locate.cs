using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public class Locate {
  static byte[] rgb(Bitmap b) {
    var d=b.LockBits(new Rectangle(0,0,b.Width,b.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
    var p=new byte[b.Width*b.Height*4];
    try { for(int y=0;y<b.Height;y++)Marshal.Copy(IntPtr.Add(d.Scan0,d.Stride*y),p,y*b.Width*4,b.Width*4); }
    finally{b.UnlockBits(d);}for(int j=3;j<p.Length;j+=4)p[j]=255; return p;
  }
  public static int Main(string[] a){
    using(var im=new Bitmap(a[0]))using(var tile=new Bitmap(a[1])){
      byte[] p=rgb(im),t=rgb(tile);int w=tile.Width,h=tile.Height;
      if(w<10||h<6||w>210||h>90)throw new Exception("Expected a small readable glyph strip.");
      var min=255;var max=0;var different=0;
      for(int i=0;i<t.Length;i+=4){var lum=(t[i]*11+t[i+1]*59+t[i+2]*30)/100;min=Math.Min(min,lum);max=Math.Max(max,lum);if(Math.Abs(t[i]-t[0])+Math.Abs(t[i+1]-t[1])+Math.Abs(t[i+2]-t[2])>80)different++;}
      if(max-min<45||different<18)throw new Exception("Empty or insufficiently contrasted glyph strip.");
      var found=new List<string>();int low=Math.Max(0,int.Parse(a[2])),high=Math.Min(im.Width-w,int.Parse(a[3]));
      for(int x=low;x<=high;x++)for(int y=Math.Max(0,int.Parse(a[4]));y<=Math.Min(im.Height-h,int.Parse(a[5]));y++){
        bool same=true;
        for(int row=0;row<h && same;row++){int at=(im.Width*(y+row)+x)*4;for(int i=0;i<w*4;i++)if(p[at+i]!=t[w*row*4+i]){same=false;break;}}
        if(same)found.Add("["+x+","+y+"]");
      }
      Console.WriteLine("["+String.Join(",",found.ToArray())+"]");return 0;
    }
  }
}

