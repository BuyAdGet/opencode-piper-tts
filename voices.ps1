param(
  [Parameter(Mandatory=$true)][ValidateSet('list','catalog','install','sample')][string]$Mode,
  [string]$VoicesDir = "",
  [string]$CacheFile = "",
  [switch]$Force,
  [string]$ModelUrl = "",
  [string]$ConfigUrl = "",
  [string]$TargetBase = "",
  [string]$SampleUrl = "",
  [string]$TargetFile = ""
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false) } catch { }

function Emit-Chunked([string]$text) {
  if ($null -eq $text) { $text = "" }
  for ($i = 0; $i -lt $text.Length; $i += 4000) {
    $len = [Math]::Min(4000, $text.Length - $i)
    [Console]::Out.WriteLine($text.Substring($i, $len))
  }
  if ($text.Length -eq 0) { [Console]::Out.WriteLine("") }
}

function Speak-Name([string]$baseName) {
  $n = $baseName -replace '\.onnx$', ''
  $parts = $n -split '-'
  if ($parts.Length -gt 1 -and $parts[0] -match '^[a-z]{2,3}_[A-Za-z]{2,4}$') { $parts = $parts[1..($parts.Length-1)] }
  $q = @('x_low','low','medium','high','x_high')
  while ($parts.Length -gt 1 -and $q -contains $parts[-1].ToLower()) { $parts = $parts[0..($parts.Length-2)] }
  $name = (($parts -join ' ') -replace '_+', ' ' -replace '\s+', ' ').Trim()
  if ($name -eq '') { return 'Stimme' }
  return (($name -split '\s+' | ForEach-Object { $_.Substring(0,1).ToUpper() + $_.Substring(1) }) -join ' ')
}

try {
  if ($Mode -eq 'list') {
    if (-not $VoicesDir -or -not (Test-Path -LiteralPath $VoicesDir)) {
      Emit-Chunked "[]"
      exit 0
    }
    $items = @()
    foreach ($f in (Get-ChildItem -LiteralPath $VoicesDir -Filter '*.onnx' -File -ErrorAction SilentlyContinue | Sort-Object Name)) {
      $base = $f.BaseName
      $cfgPath = $f.FullName + '.json'
      $quality = ''
      $lang = ''
      $speakers = 1
      if (Test-Path -LiteralPath $cfgPath) {
        # Regex statt ConvertFrom-Json: phoneme_id_map enthaelt doppelte Schluessel ("X" und "x")
        try {
          $raw = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8
          $m = [regex]::Match($raw, '"quality"\s*:\s*"([^"]+)"')
          if ($m.Success) { $quality = $m.Groups[1].Value }
          $m = [regex]::Match($raw, '"code"\s*:\s*"([^"]+)"')
          if ($m.Success) { $lang = $m.Groups[1].Value }
          $m = [regex]::Match($raw, '"num_speakers"\s*:\s*(\d+)')
          if ($m.Success) { $speakers = [int]$m.Groups[1].Value }
        } catch { }
      }
      $items += [pscustomobject]@{
        id = $base
        base = $base
        label = (Speak-Name ($base + '.onnx'))
        quality = $quality
        language = $lang
        speakers = $speakers
        size = [int64]$f.Length
        path = $f.FullName
      }
    }
    Emit-Chunked (ConvertTo-Json -InputObject @($items) -Depth 4 -Compress)
    exit 0
  }

  if ($Mode -eq 'catalog') {
    if (-not $CacheFile) { throw "CacheFile fehlt" }
    $dir = Split-Path -Parent $CacheFile
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $need = $Force -or -not (Test-Path -LiteralPath $CacheFile)
    if (-not $need) {
      try {
        $age = (Get-Date) - (Get-Item -LiteralPath $CacheFile).LastWriteTime
        if ($age.TotalHours -ge 24) { $need = $true }
      } catch { $need = $true }
    }
    if ($need) {
      $url = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/voices.json'
      try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      } catch { }
      $tmp = $CacheFile + '.tmp'
      Invoke-WebRequest -Uri $url -OutFile $tmp -UseBasicParsing -TimeoutSec 45
      Move-Item -LiteralPath $tmp -Destination $CacheFile -Force
    }
    $raw = Get-Content -LiteralPath $CacheFile -Raw -Encoding UTF8
    Emit-Chunked $raw
    exit 0
  }

  if ($Mode -eq 'install') {
    if (-not $ModelUrl -or -not $ConfigUrl -or -not $TargetBase) { throw "Parameter fehlen" }
    $dir = Split-Path -Parent $TargetBase
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }
    $modelTmp = $TargetBase + '.onnx.tmp'
    $cfgTmp = $TargetBase + '.onnx.json.tmp'
    Invoke-WebRequest -Uri $ModelUrl -OutFile $modelTmp -UseBasicParsing -TimeoutSec 600
    Invoke-WebRequest -Uri $ConfigUrl -OutFile $cfgTmp -UseBasicParsing -TimeoutSec 120
    if ((Get-Item -LiteralPath $modelTmp).Length -lt 1000) { throw "Modelldatei zu klein" }
    Move-Item -LiteralPath $modelTmp -Destination ($TargetBase + '.onnx') -Force
    Move-Item -LiteralPath $cfgTmp -Destination ($TargetBase + '.onnx.json') -Force
    Emit-Chunked (ConvertTo-Json -InputObject @{ ok = $true; base = $TargetBase } -Compress)
    exit 0
  }

  if ($Mode -eq 'sample') {
    if (-not $SampleUrl -or -not $TargetFile) { throw "Parameter fehlen" }
    $dir = Split-Path -Parent $TargetFile
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    if (-not (Test-Path -LiteralPath $TargetFile) -or (Get-Item -LiteralPath $TargetFile).Length -lt 1000) {
      try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }
      $tmp = $TargetFile + ".tmp"
      Invoke-WebRequest -Uri $SampleUrl -OutFile $tmp -UseBasicParsing -TimeoutSec 60
      if ((Get-Item -LiteralPath $tmp).Length -lt 1000) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue; throw "Vorschau leer" }
      $fs = [IO.File]::OpenRead($tmp)
      try { $buf = New-Object byte[] 4; [void]$fs.Read($buf, 0, 4) } finally { $fs.Close() }
      if ([Text.Encoding]::ASCII.GetString($buf) -ne 'RIFF') { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue; throw "Keine WAV-Vorschau" }
      Move-Item -LiteralPath $tmp -Destination $TargetFile -Force
    }
    Emit-Chunked (ConvertTo-Json -InputObject @{ ok = $true; file = $TargetFile } -Compress)
    exit 0
  }

  throw "Unbekannter Modus: $Mode"
} catch {
  [Console]::Error.Write($_.Exception.Message)
  exit 1
}
