$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class TutorNative {
 public delegate bool EnumProc(IntPtr h, IntPtr p);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc c, IntPtr p);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr h);
 [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a,uint b,bool attach);
 [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int c);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern int GetSystemMetrics(int n);
 [StructLayout(LayoutKind.Sequential)] public struct POINT { public int x,y; }
 [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
 [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flags);
 public static void CheckPoint(IntPtr h,int x,int y) { if(GetAncestor(WindowFromPoint(new POINT{x=x,y=y}),2)!=h)throw new Exception("Another window covers this target; reveal the selected application before retrying."); }
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder text,int count);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h,uint message,IntPtr count,StringBuilder text,uint flags,uint timeout,out IntPtr result);
 [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h,int index);
 public static bool IsEdit(IntPtr h) { var text=new StringBuilder(256);GetClassName(h,text,256);return text.ToString().IndexOf("EDIT",StringComparison.OrdinalIgnoreCase)>=0; }
 public static bool IsPassword(IntPtr h) { return IsEdit(h)&&(GetWindowLong(h,-16)&32)!=0; }
 public static string Text(IntPtr h) { if(IsPassword(h))return "";var text=new StringBuilder(1001);IntPtr result;SendMessageTimeout(h,13,(IntPtr)1001,text,2,500,out result);return text.ToString(); }
 [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs,int size);
 [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left,Top,Right,Bottom; }
 [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
 [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSE mi; [FieldOffset(0)] public KEY ki; }
 [StructLayout(LayoutKind.Sequential)] struct MOUSE { public int dx,dy; public uint data,flags,time; public UIntPtr extra; }
 [StructLayout(LayoutKind.Sequential)] struct KEY { public ushort vk,scan; public uint flags,time; public UIntPtr extra; }
 static void Send(INPUT[] list) { if(SendInput((uint)list.Length,list,Marshal.SizeOf(typeof(INPUT)))!=list.Length) throw new Exception("Windows input was blocked or incomplete."); }
 static INPUT Key(ushort vk,ushort scan,uint flags) { return new INPUT{type=1,u=new UNION{ki=new KEY{vk=vk,scan=scan,flags=flags}}}; }
 public static void Type(string text) { var list=new List<INPUT>(); foreach(char c in text){list.Add(Key(0,c,4));list.Add(Key(0,c,6));} if(list.Count>0) Send(list.ToArray()); }
 public static void Keys(ushort[] keys) { var list=new List<INPUT>(); foreach(ushort k in keys) list.Add(Key(k,0,0)); for(int i=keys.Length-1;i>=0;i--)list.Add(Key(keys[i],0,2)); Send(list.ToArray()); }
 public static void Click(int x,int y,bool right,int count) { SetCursorPos(x,y); var list=new List<INPUT>(); for(int i=0;i<count;i++){list.Add(new INPUT{type=0,u=new UNION{mi=new MOUSE{flags=right?8u:2u}}});list.Add(new INPUT{type=0,u=new UNION{mi=new MOUSE{flags=right?16u:4u}}});}Send(list.ToArray()); }
 public static void Scroll(int amount) { Send(new[]{new INPUT{type=0,u=new UNION{mi=new MOUSE{data=unchecked((uint)amount),flags=2048}}}}); }
 public static object[] Windows(int exclude) { var result=new List<object>(); EnumWindows((h,p)=>{uint pid;GetWindowThreadProcessId(h,out pid);if(IsWindowVisible(h)&&pid!=exclude){var s=new StringBuilder(512);GetWindowText(h,s,512);if(s.Length>0)result.Add(new {id=h.ToInt64().ToString(),pid=(int)pid,title=s.ToString()});}return true;},IntPtr.Zero);return result.ToArray(); }
 public static int Pid(IntPtr h) { uint p;GetWindowThreadProcessId(h,out p);return (int)p; }
 public static object Bounds(IntPtr h) { RECT r;if(!GetWindowRect(h,out r))throw new Exception("Target window no longer exists."); return new {x=r.Left,y=r.Top,width=r.Right-r.Left,height=r.Bottom-r.Top}; }
 public static bool Focus(IntPtr h) {
   ShowWindow(h,9);
   var foreground=GetForegroundWindow(); uint unused;
   var targetThread=GetWindowThreadProcessId(h,out unused);
   var foregroundThread=foreground==IntPtr.Zero?0:GetWindowThreadProcessId(foreground,out unused);
   var attached=foregroundThread!=0 && foregroundThread!=targetThread && AttachThreadInput(targetThread,foregroundThread,true);
   try { BringWindowToTop(h); SetForegroundWindow(h); SetFocus(h); }
   finally { if(attached) AttachThreadInput(targetThread,foregroundThread,false); }
   return GetForegroundWindow()==h;
 }
}
'@
$nodes = @{}
$frame = ''
$frameWindow = ''
function Run-Request($r) {
 if ($r.action -eq 'list') { return @{ windows = @([TutorNative]::Windows([int]$r.excludePid)) } }
 if ($r.action -eq 'display') { return @{ x=[TutorNative]::GetSystemMetrics(76); y=[TutorNative]::GetSystemMetrics(77); width=[TutorNative]::GetSystemMetrics(78); height=[TutorNative]::GetSystemMetrics(79) } }
 $hwnd = [IntPtr][long]$r.windowId
 if ([TutorNative]::Pid($hwnd) -ne [int]$r.pid -or [int]$r.pid -eq [int]$r.excludePid) { throw 'The selected application changed or is not allowed.' }
 if ($r.action -eq 'focus') { if(![TutorNative]::Focus($hwnd)){throw 'Windows did not allow focusing the selected application.'}; return @{focused=$true} }
 if ($r.action -eq 'window') { $m=@{minimize=6;maximize=3;restore=9}; if (!$m.ContainsKey([string]$r.mode)) {throw 'Unsupported window action.'};[void][TutorNative]::ShowWindow($hwnd,$m[[string]$r.mode]);return @{completed=$true} }
 if ($r.action -eq 'snapshot') {
   $script:nodes=@{}; $script:frame=[guid]::NewGuid().ToString(); $script:frameWindow=[string]$r.windowId
   $root=[System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
   $all=$root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
   $items=New-Object System.Collections.ArrayList
   for($i=0;$i -lt [Math]::Min($all.Count,800);$i++) {
     try { $e=$all.Item($i);$c=$e.Current;$handle=[IntPtr]$c.NativeWindowHandle;if($c.IsOffscreen -or !$c.IsEnabled -or $c.IsPassword -or [TutorNative]::IsPassword($handle)){continue};$b=$c.BoundingRectangle;if($b.Width -le 0 -or $b.Height -le 0){continue}
       $id=$script:frame+':'+$i; $script:nodes[$id]=$e; $v='';$pattern=$null
       if($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)){$v=$pattern.Current.Value;if($v.Length -gt 1000){$v=$v.Substring(0,1000)}}
       $role=$c.ControlType.ProgrammaticName.Replace('ControlType.','');if([TutorNative]::IsEdit($handle)){$role='Edit';if(!$v){$v=[TutorNative]::Text($handle)}}
       [void]$items.Add(@{id=$id;name=$c.Name;role=$role;value=$v;enabled=$c.IsEnabled;bounds=@{x=$b.X;y=$b.Y;width=$b.Width;height=$b.Height}})
     } catch { }
   }
   return @{frameId=$script:frame;windowId=[string]$r.windowId;active=([TutorNative]::GetForegroundWindow() -eq $hwnd);bounds=[TutorNative]::Bounds($hwnd);targets=@($items.ToArray());truncated=($all.Count -gt 800)}
 }
 $focused=[TutorNative]::Focus($hwnd)
 if($r.action -eq 'type' -or $r.action -eq 'click') {
   if([string]$r.frameId -ne $script:frame -or [string]$r.windowId -ne $script:frameWindow -or !$script:nodes.ContainsKey([string]$r.targetId)){throw 'Stale target. Observe the window again.'}
   $e=$script:nodes[[string]$r.targetId];$c=$e.Current;if(!$c.IsEnabled -or $c.IsOffscreen -or $c.IsPassword){throw 'Target is unavailable or protected.'}
   if([string]$c.Name -ne [string]$r.expectedName){throw 'Target label changed. Observe again.'}
   if($r.action -eq 'type') { $p=$null;if($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$p) -and !$p.Current.IsReadOnly){$p.SetValue([string]$r.text);return @{verified=($p.Current.Value -eq [string]$r.text);method='uia-value'}}; if(![TutorNative]::IsEdit([IntPtr]$c.NativeWindowHandle)){throw 'This control does not expose a writable text pattern.'};if(!$focused){throw 'Windows did not allow focusing the selected application for keyboard input.'};$b=$c.BoundingRectangle;$x=[int]($b.X+$b.Width/2);$y=[int]($b.Y+$b.Height/2);[TutorNative]::CheckPoint($hwnd,$x,$y);[TutorNative]::Click($x,$y,$false,1);[TutorNative]::Keys([uint16[]]@(17,65));[TutorNative]::Type([string]$r.text);return @{injected=$true;verification='Observe the resulting text before claiming completion.'} }
   if($r.action -eq 'click') { $invoke=$null;if($e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)){$invoke.Invoke();return @{invoked=$true;method='uia-invoke'}};if(!$focused){throw 'Windows did not allow focusing the selected application for pointer input.'} }
   $b=$c.BoundingRectangle;$outer=[TutorNative]::Bounds($hwnd);$x=[int]($b.X+$b.Width/2);$y=[int]($b.Y+$b.Height/2)
   if($x -lt $outer.x -or $y -lt $outer.y -or $x -ge $outer.x+$outer.width -or $y -ge $outer.y+$outer.height){throw 'Target is outside the selected window.'}
   [TutorNative]::CheckPoint($hwnd,$x,$y);[TutorNative]::Click($x,$y,([string]$r.button -eq 'right'),[int]$r.count);return @{injected=$true;verification='Capture updated state to verify the expected result.'}
 }
 if($r.action -eq 'scroll'){[TutorNative]::Scroll([int]$r.amount);return @{injected=$true}}
 if($r.action -eq 'keys'){
   $map=@{CTRL=17;ALT=18;SHIFT=16;ENTER=13;TAB=9;ESCAPE=27;BACKSPACE=8;DELETE=46;HOME=36;END=35;PAGEUP=33;PAGEDOWN=34;LEFT=37;UP=38;RIGHT=39;DOWN=40;F5=116}
   $keys=New-Object 'System.Collections.Generic.List[uint16]';foreach($key in $r.keys){$k=([string]$key).ToUpper();if($map.ContainsKey($k)){$keys.Add([uint16]$map[$k])}elseif($k -match '^[A-Z0-9]$'){$keys.Add([uint16][char]$k)}else{throw 'Unsupported key.'}}
   [TutorNative]::Keys($keys.ToArray());return @{injected=$true}
 }
 throw 'Unsupported desktop command.'
}
while($null -ne ($line=[Console]::ReadLine())) {
 try { $request=$line|ConvertFrom-Json;$result=Run-Request $request;@{id=$request.id;ok=$true;data=$result}|ConvertTo-Json -Depth 14 -Compress|%{[Console]::WriteLine($_)} }
 catch { @{id=$request.id;ok=$false;error=$_.Exception.Message}|ConvertTo-Json -Compress|%{[Console]::WriteLine($_)} }
}
