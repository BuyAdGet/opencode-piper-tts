param(
  [string]$Piper = "$env:USERPROFILE\.local\bin\piper\piper.exe",
  [string]$Model = "$env:USERPROFILE\.local\share\piper-voices\de_DE-thorsten-medium.onnx",
  [string]$VoiceId = "",
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false) } catch { }
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

function Download-File([string]$url, [string]$dest) {
  $dir = Split-Path -Parent $dest
  if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $tmp = $dest + '.download'
  Invoke-WebRequest -Uri $url -OutFile $tmp -UseBasicParsing -TimeoutSec 600
  Move-Item -LiteralPath $tmp -Destination $dest -Force
}

# 1) Piper-Binary (offizielles Windows-Release) installieren, falls noetig
if ($Force -or -not (Test-Path -LiteralPath $Piper)) {
  $zip = Join-Path $env:TEMP ("piper-setup-" + [guid]::NewGuid().ToString("N") + ".zip")
  $extract = Join-Path $env:TEMP ("piper-setup-" + [guid]::NewGuid().ToString("N"))
  Download-File 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip' $zip
  Expand-Archive -LiteralPath $zip -DestinationPath $extract -Force
  $target = Split-Path -Parent $Piper
  if (-not (Test-Path -LiteralPath $target)) { New-Item -ItemType Directory -Force -Path $target | Out-Null }
  $inner = Join-Path $extract 'piper'
  if (Test-Path -LiteralPath $inner) {
    Copy-Item (Join-Path $inner '*') $target -Recurse -Force
  } else {
    Copy-Item (Join-Path $extract '*') $target -Recurse -Force
  }
  Remove-Item -LiteralPath $zip -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $extract -Recurse -Force -ErrorAction SilentlyContinue
  if (-not (Test-Path -LiteralPath $Piper)) { throw "Piper konnte nicht nach $Piper entpackt werden" }
  [Console]::Out.WriteLine("Piper installiert: $Piper")
}

# 2) Stimme aus dem offiziellen Katalog laden, falls noetig
if ($Force -or -not (Test-Path -LiteralPath $Model) -or -not (Test-Path -LiteralPath ($Model + '.json'))) {
  $id = $VoiceId
  if (-not $id) { $id = [IO.Path]::GetFileNameWithoutExtension($Model) }
  $parts = $id.Split('-')
  if ($parts.Length -lt 3) { throw "VoiceId '$id' nicht erkannt (erwartet z. B. de_DE-thorsten-medium)" }
  $code = $parts[0]
  $quality = $parts[$parts.Length - 1]
  $name = ($parts[1..($parts.Length - 2)] -join '-')
  $family = $code.Split('_')[0]
  $baseUrl = "https://huggingface.co/rhasspy/piper-voices/resolve/main/$family/$code/$name/$quality/$id"
  Download-File ($baseUrl + '.onnx') $Model
  Download-File ($baseUrl + '.onnx.json') ($Model + '.json')
  [Console]::Out.WriteLine("Stimme installiert: $Model")
}

[Console]::Out.WriteLine('Piper und Stimme sind bereit.')
exit 0
