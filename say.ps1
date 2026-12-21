param(
  [Parameter(Mandatory=$true)][string]$Piper,
  [Parameter(Mandatory=$true)][string]$Model,
  [string]$TextB64 = "",
  [string]$OutFile = "",
  [string]$PlayFile = "",
  [double]$Speed = 1.0,
  [double]$NoiseScale = 0.667,
  [double]$NoiseW = 0.8,
  [double]$SentenceSilence = 0.2,
  [int]$Speaker = -1,
  [switch]$NoPlay
)
$ErrorActionPreference = 'Stop'

function Play-Wav([string]$path) {
  $mutex = New-Object Threading.Mutex($false, "Local\piper-voice-speaker")
  $acquired = $false
  try {
    try {
      $acquired = $mutex.WaitOne(30000)
    } catch [Threading.AbandonedMutexException] {
      $acquired = $true
    }
    if (-not $acquired) { return $false }
    $player = New-Object System.Media.SoundPlayer $path
    $player.Load()
    $player.PlaySync()
    $player.Dispose()
    return $true
  } finally {
    try { if ($acquired) { $mutex.ReleaseMutex() } } catch { }
    try { $mutex.Dispose() } catch { }
  }
}

function Invoke-Piper([string]$text, [string]$outPath) {
  $inv = [Globalization.CultureInfo]::InvariantCulture
  $psi = New-Object Diagnostics.ProcessStartInfo
  $psi.FileName = $Piper
  $psi.Arguments =
    '-m "' + $Model + '" -f "' + $outPath + '" --length_scale ' + $Speed.ToString($inv) +
    ' --noise_scale ' + $NoiseScale.ToString($inv) +
    ' --noise_w ' + $NoiseW.ToString($inv) +
    ' --sentence_silence ' + $SentenceSilence.ToString($inv) +
    $(if ($Speaker -ge 0) { ' -s ' + $Speaker } else { '' }) + ' -q'
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $p = [Diagnostics.Process]::Start($psi)
  try {
    $sw = New-Object IO.StreamWriter($p.StandardInput.BaseStream, (New-Object Text.UTF8Encoding($false)))
    $sw.Write($text)
    $sw.Flush()
    $sw.Close()
    $null = $p.StandardOutput.ReadToEnd()
    $err = $p.StandardError.ReadToEnd()
    $p.WaitForExit()
    if ($p.ExitCode -ne 0) {
      [Console]::Error.Write($err)
      return $false
    }
  } finally {
    if ($p -ne $null -and -not $p.HasExited) { try { $p.Kill() } catch { } }
  }
  return (Test-Path -LiteralPath $outPath)
}

if ($PlayFile -ne "") {
  if (-not (Test-Path -LiteralPath $PlayFile)) {
    [Console]::Error.Write("WAV-Datei fehlt: $PlayFile")
    exit 4
  }
  try {
    if (-not $NoPlay) { $null = Play-Wav $PlayFile }
  } finally {
    if (Test-Path -LiteralPath $PlayFile) { Remove-Item -LiteralPath $PlayFile -Force -ErrorAction SilentlyContinue }
  }
  exit 0
}

$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($TextB64))

if ($OutFile -ne "") {
  $parent = Split-Path -Parent $OutFile
  if ($parent -and -not (Test-Path -LiteralPath $parent)) {
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
  }
  if (-not (Invoke-Piper $text $OutFile)) { exit 1 }
  exit 0
}

$out = Join-Path $env:TEMP ("piper-voice-" + [guid]::NewGuid().ToString("N") + ".wav")
try {
  if (-not (Invoke-Piper $text $out)) { exit 1 }
  if (-not $NoPlay) { $null = Play-Wav $out }
} finally {
  if (Test-Path -LiteralPath $out) { Remove-Item -LiteralPath $out -Force -ErrorAction SilentlyContinue }
}
