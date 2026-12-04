# Windows playback check for a video file through Windows Media Foundation (the decoder stack the
# built-in Media Player and Photos apps use), via the WinRT media APIs from Windows PowerShell 5.1:
#   1. StorageFile video properties (shell property handler): duration, width, height.
#   2. MediaClip.CreateFromFileAsync (opens the file through Media Foundation; throws if it cannot).
#   3. MediaComposition.GetThumbnailAsync at three times: decodes frames, saved as JPGs.
#   4. MediaComposition.RenderToFileAsync to a small MP4: decodes every frame of the clip.
# Prints one JSON line. Usage (called by tools/qa/recorder.mjs):
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\qa\winplay.ps1 -Path <file.mp4> -OutDir <dir>
param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][string]$OutDir)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFolder, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Editing.MediaClip, Windows.Media.Editing, ContentType = WindowsRuntime]
$null = [Windows.Media.Editing.MediaComposition, Windows.Media.Editing, ContentType = WindowsRuntime]
$null = [Windows.Media.MediaProperties.MediaEncodingProfile, Windows.Media.MediaProperties, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.ImageStream, Windows.Graphics.Imaging, ContentType = WindowsRuntime]

$ext = [System.WindowsRuntimeSystemExtensions].GetMethods()
$asTaskOp = $ext | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
$asTaskOpProg = $ext | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperationWithProgress`2' } | Select-Object -First 1
function Wait-Op($op, [Type]$t) {
  $task = $asTaskOp.MakeGenericMethod($t).Invoke($null, @($op))
  $null = $task.Wait(-1)
  return $task.Result
}
function Wait-OpProgress($op, [Type]$t, [Type]$p) {
  $task = $asTaskOpProg.MakeGenericMethod($t, $p).Invoke($null, @($op))
  $null = $task.Wait(-1)
  return $task.Result
}

$out = [ordered]@{ path = $Path; ok = $false }
try {
  $full = (Resolve-Path $Path).Path
  $null = New-Item -ItemType Directory -Force -Path $OutDir
  $outFull = (Resolve-Path $OutDir).Path
  $file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($full)) ([Windows.Storage.StorageFile])
  $props = Wait-Op ($file.Properties.GetVideoPropertiesAsync()) ([Windows.Storage.FileProperties.VideoProperties])
  $out.shellDurationS = [math]::Round($props.Duration.TotalSeconds, 3)
  $out.shellWidth = $props.Width
  $out.shellHeight = $props.Height
  $clip = Wait-Op ([Windows.Media.Editing.MediaClip]::CreateFromFileAsync($file)) ([Windows.Media.Editing.MediaClip])
  $out.mfDurationS = [math]::Round($clip.OriginalDuration.TotalSeconds, 3)
  $comp = New-Object Windows.Media.Editing.MediaComposition
  $null = [System.Collections.Generic.ICollection[Windows.Media.Editing.MediaClip]].GetMethod('Add').Invoke($comp.Clips, @($clip))
  $thumbs = @()
  $base = [System.IO.Path]::GetFileNameWithoutExtension($full)
  foreach ($t in @(1.0, 5.0, ($clip.OriginalDuration.TotalSeconds - 0.6))) {
    $img = Wait-Op ($comp.GetThumbnailAsync([TimeSpan]::FromSeconds($t), 0, 0, [Windows.Media.Editing.VideoFramePrecision]::NearestFrame)) ([Windows.Graphics.Imaging.ImageStream])
    $dst = Join-Path $outFull ("{0}-win-{1:0.0}s.jpg" -f $base, $t)
    $src = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($img)
    $fs = [System.IO.File]::Create($dst)
    $src.CopyTo($fs)
    $fs.Close(); $src.Close()
    $thumbs += [ordered]@{ t = $t; file = $dst; bytes = (Get-Item $dst).Length }
  }
  $out.thumbnails = $thumbs
  # Full decode: re-render the whole clip through Media Foundation into a small MP4.
  $folder = Wait-Op ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync($outFull)) ([Windows.Storage.StorageFolder])
  $dstFile = Wait-Op ($folder.CreateFileAsync("$base-win-rerender.mp4", [Windows.Storage.CreationCollisionOption]::ReplaceExisting)) ([Windows.Storage.StorageFile])
  $profile = [Windows.Media.MediaProperties.MediaEncodingProfile]::CreateMp4([Windows.Media.MediaProperties.VideoEncodingQuality]::Vga)
  $t0 = Get-Date
  $reason = Wait-OpProgress ($comp.RenderToFileAsync($dstFile, [Windows.Media.Editing.MediaTrimmingPreference]::Precise, $profile)) ([Windows.Media.Transcoding.TranscodeFailureReason]) ([double])
  $out.rerender = [ordered]@{ result = "$reason"; seconds = [math]::Round(((Get-Date) - $t0).TotalSeconds, 2); file = $dstFile.Path; bytes = (Get-Item $dstFile.Path).Length }
  $out.ok = ("$reason" -eq 'None') -and ($thumbs.Count -eq 3) -and ($out.mfDurationS -gt 0)
} catch {
  $out.error = $_.Exception.Message
  if ($_.Exception.InnerException) { $out.inner = $_.Exception.InnerException.Message }
}
$out | ConvertTo-Json -Compress -Depth 5


