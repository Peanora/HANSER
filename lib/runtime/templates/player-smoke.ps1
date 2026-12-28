$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class HANSERFrame {
  private delegate bool Callback(IntPtr h, IntPtr data);
  [DllImport("user32.dll")] private static extern bool EnumWindows(Callback cb, IntPtr data);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr h,System.Text.StringBuilder name,int n);
  [DllImport("user32.dll")] private static extern bool ShowWindowAsync(IntPtr h,int cmd);
  [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr h);
  public static string OwnedClass(IntPtr h,uint pid) {
    uint owner;
    GetWindowThreadProcessId(h,out owner);
    if(owner!=pid) return "";
    var name=new System.Text.StringBuilder(256);
    GetClassName(h,name,256);
    return name.ToString();
  }
  public static bool CanCapture(IntPtr h,uint pid) {
    return OwnedClass(h,pid)=="UnityWndClass" && IsWindowVisible(h) && IsWindowEnabled(h);
  }
  public static void RevealPlayer(uint pid) {
    EnumWindows(delegate(IntPtr h,IntPtr data) {
      if(OwnedClass(h,pid)!="UnityWndClass") return true;
      ShowWindowAsync(h,4);
      return false;
    },IntPtr.Zero);
  }
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out Rect rect);
  public struct Rect {public int x,y,w,h;}
}
'@
[void][HANSERFrame]::SetThreadDpiAwarenessContext([intptr](-4))
$root = (Get-Location).Path
$exe = Join-Path $root 'Windows\Game.exe'
$log = Join-Path $root 'player.log'
$player = Start-Process -FilePath $exe -WindowStyle Hidden -WorkingDirectory (Split-Path $exe) -PassThru -ArgumentList ('-popupwindow -screen-fullscreen 0 -screen-width 1280 -screen-height 720 -logFile "' + $log + '"')
try {
  $until = [DateTime]::UtcNow.AddSeconds(100)
  do {
    Start-Sleep -Milliseconds 50
    $player.Refresh()
    if ($player.HasExited) { throw 'Player exited before rendering' }
    $window = $player.MainWindowHandle
    if ($player.Path -ne $exe) { continue }
    if ([HANSERFrame]::OwnedClass($window,$player.Id) -eq '#32770') { throw 'Player displayed a system dialog instead of its game window' }
    if (![HANSERFrame]::CanCapture($window,$player.Id)) { [HANSERFrame]::RevealPlayer($player.Id); continue }
    if (!$player.Responding) { continue }
    if (!(Test-Path -LiteralPath $log) -or !(Select-String -LiteralPath $log -Pattern 'UnloadTime:|first frame' -Quiet)) { continue }
    Start-Sleep -Milliseconds 5000
    $player.Refresh()
    if ($player.HasExited -or $player.MainWindowHandle -ne $window -or ![HANSERFrame]::CanCapture($window,$player.Id)) { continue }
    $rect = New-Object HANSERFrame+Rect
    if (![HANSERFrame]::GetClientRect($window,[ref]$rect) -or $rect.w -lt 320 -or $rect.h -lt 200 -or $rect.w -gt 8192 -or $rect.h -gt 8192) { continue }
    $image = [Drawing.Bitmap]::new($rect.w,$rect.h)
    try {
      $graphics = [Drawing.Graphics]::FromImage($image)
      $dc = $graphics.GetHdc()
      try { $ok = [HANSERFrame]::PrintWindow($window,$dc,3) }
      finally { $graphics.ReleaseHdc($dc); $graphics.Dispose() }
      if (!$ok -or ![HANSERFrame]::CanCapture($window,$player.Id)) { continue }
      $colors = @{}
      for ($y=0; $y -lt $rect.h; $y+=32) {
        for ($x=0; $x -lt $rect.w; $x+=32) { $colors[$image.GetPixel($x,$y).ToArgb()] = 1 }
      }
      if ($colors.Count -lt 3) { continue }
      [IO.File]::WriteAllText((Join-Path $root 'player.pid'),[string]$player.Id)
      $image.Save((Join-Path $root 'first-frame.png'),[Drawing.Imaging.ImageFormat]::Png)
      return
    } finally { $image.Dispose() }
  } while ([DateTime]::UtcNow -lt $until)
  throw 'Player first frame timeout'
} finally {
  if (!$player.HasExited) {
    [void]$player.CloseMainWindow()
    if (!$player.WaitForExit(5000)) { $player.Kill(); $player.WaitForExit() }
  }
}
