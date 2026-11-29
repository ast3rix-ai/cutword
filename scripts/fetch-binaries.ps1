<#
.SYNOPSIS
  Downloads the sidecar binaries Cutword needs into src-tauri/binaries/ (Windows x64).

.DESCRIPTION
  - FFmpeg + FFprobe  : gyan.dev "release essentials" build (includes libass, NVENC, libx264).
                        Saved as ffmpeg-<triple>.exe / ffprobe-<triple>.exe (Tauri externalBin names).
  - whisper.cpp CLI   : newest official ggml-org/whisper.cpp GitHub release that carries Windows assets.
                        GPU  -> src-tauri/binaries/whisper/      (whisper-bin-win-cuda-12.4.0-x64.zip, ~700 MB)
                        CPU  -> src-tauri/binaries/whisper-cpu/  (whisper-bin-x64.zip, ~9 MB, always fetched as fallback)
                        whisper-cli needs the DLLs next to it, so it ships as a resource folder, not a single sidecar.
  Models are NOT downloaded here; the app downloads them on first run into its data dir.

.PARAMETER CpuOnly
  Skip the large CUDA build. The CPU build is used for transcription.

.PARAMETER Force
  Re-download even if the files already exist.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/fetch-binaries.ps1
  powershell -ExecutionPolicy Bypass -File scripts/fetch-binaries.ps1 -CpuOnly
#>
param(
  [switch]$CpuOnly,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is 10x slower with the progress bar
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root = Split-Path -Parent $PSScriptRoot
$Bin = Join-Path $Root 'src-tauri\binaries'
$Triple = 'x86_64-pc-windows-msvc'
$Tmp = Join-Path ([IO.Path]::GetTempPath()) ("cutword-fetch-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force $Bin, $Tmp | Out-Null

function Get-File($Url, $Out) {
  Write-Host "  downloading $Url"
  # curl.exe ships with Windows 10+ and is much faster than Invoke-WebRequest for large files.
  $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
  if ($curl) {
    & $curl.Source -L --fail --retry 3 -o $Out $Url
    if ($LASTEXITCODE -ne 0) { throw "download failed: $Url" }
  } else {
    Invoke-WebRequest -Uri $Url -OutFile $Out -UseBasicParsing
  }
}

function Expand-To($Zip, $Dest) {
  if (Test-Path $Dest) { Remove-Item -Recurse -Force $Dest }
  Expand-Archive -Path $Zip -DestinationPath $Dest -Force
}

# ---------------------------------------------------------------- FFmpeg
$ffmpegOut = Join-Path $Bin "ffmpeg-$Triple.exe"
$ffprobeOut = Join-Path $Bin "ffprobe-$Triple.exe"
if ($Force -or -not (Test-Path $ffmpegOut) -or -not (Test-Path $ffprobeOut)) {
  Write-Host '[ffmpeg] gyan.dev release essentials'
  $zip = Join-Path $Tmp 'ffmpeg.zip'
  Get-File 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' $zip
  $x = Join-Path $Tmp 'ffmpeg'
  Expand-To $zip $x
  $exe = Get-ChildItem -Recurse -Path $x -Filter 'ffmpeg.exe' | Select-Object -First 1
  if (-not $exe) { throw 'ffmpeg.exe not found in archive' }
  Copy-Item $exe.FullName $ffmpegOut -Force
  Copy-Item (Join-Path $exe.DirectoryName 'ffprobe.exe') $ffprobeOut -Force
} else { Write-Host '[ffmpeg] present, skipping (use -Force to refresh)' }

# ---------------------------------------------------------------- whisper.cpp
Write-Host '[whisper.cpp] resolving newest ggml-org/whisper.cpp release with Windows assets'
$headers = @{ 'User-Agent' = 'cutword-fetch-binaries'; 'Accept' = 'application/vnd.github+json' }
$releases = Invoke-RestMethod -Headers $headers -Uri 'https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=15'
# Tagged versions (v1.x.y) currently ship without assets; the build-numbered releases (bNNNN) carry them.
$rel = $releases | Where-Object { $_.assets | Where-Object { $_.name -eq 'whisper-bin-x64.zip' } } | Select-Object -First 1
if (-not $rel) { throw 'No whisper.cpp release with whisper-bin-x64.zip found' }
Write-Host "  release $($rel.tag_name) ($($rel.published_at))"

function Install-Whisper($AssetPatterns, $DestName) {
  $asset = $null
  foreach ($p in $AssetPatterns) {
    $asset = $rel.assets | Where-Object { $_.name -like $p } | Select-Object -First 1
    if ($asset) { break }
  }
  if (-not $asset) { Write-Warning "no asset matching $($AssetPatterns -join ', ')"; return $false }
  $dest = Join-Path $Bin $DestName
  $marker = Join-Path $dest '.release'
  if (-not $Force -and (Test-Path $marker) -and ((Get-Content $marker -Raw).Trim() -eq "$($rel.tag_name)/$($asset.name)")) {
    Write-Host "  $DestName up to date ($($asset.name))"; return $true
  }
  $zip = Join-Path $Tmp $asset.name
  Get-File $asset.browser_download_url $zip
  $x = Join-Path $Tmp ($DestName + '-x')
  Expand-To $zip $x
  $cli = Get-ChildItem -Recurse -Path $x -Filter 'whisper-cli.exe' | Select-Object -First 1
  if (-not $cli) { throw "whisper-cli.exe not found in $($asset.name)" }
  if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
  New-Item -ItemType Directory -Force $dest | Out-Null
  # keep the CLI and every DLL it needs, skip the other example programs
  Copy-Item $cli.FullName (Join-Path $dest 'whisper-cli.exe')
  Get-ChildItem -Path $cli.DirectoryName -Filter '*.dll' | Copy-Item -Destination $dest
  Set-Content -Path $marker -Value "$($rel.tag_name)/$($asset.name)" -Encoding ascii
  Write-Host "  installed $($asset.name) -> binaries\$DestName"
  return $true
}

[void](Install-Whisper @('whisper-bin-x64.zip') 'whisper-cpu')
if (-not $CpuOnly) {
  [void](Install-Whisper @('whisper-bin-win-cuda-12*-x64.zip', 'whisper-cublas-12*-bin-x64.zip', 'whisper-bin-win-cuda-11*-x64.zip', 'whisper-cublas-11*-bin-x64.zip') 'whisper')
} else {
  Write-Host '  -CpuOnly: skipping CUDA build'
}

Remove-Item -Recurse -Force $Tmp -ErrorAction SilentlyContinue
Write-Host ''
Write-Host 'Done. Contents of src-tauri/binaries:'
Get-ChildItem $Bin | Format-Table Name, Length -AutoSize
