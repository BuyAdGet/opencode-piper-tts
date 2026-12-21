param(
  [string]$InstallDir = "$env:USERPROFILE\.config\opencode\plugins\opencode-piper-tts",
  [string]$VoiceId = 'de_DE-thorsten-medium',
  [string]$Piper = "$env:USERPROFILE\.local\bin\piper\piper.exe",
  [string]$Model = "",
  [switch]$SkipDeps,
  [switch]$NoConfig,
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false) } catch { }
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

if (-not $Model) { $Model = Join-Path $env:USERPROFILE ".local\share\piper-voices\$VoiceId.onnx" }
$repoUrl = 'https://github.com/BuyAdGet/opencode-piper-tts'

# Quelle bestimmen: lokaler Repo-Ordner oder Download von GitHub
$source = $null
$tmpExtract = $null
if ($PSScriptRoot -and (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'plugin.toml'))) {
  $source = $PSScriptRoot
} else {
  $zip = Join-Path $env:TEMP ("opencode-piper-tts-" + [guid]::NewGuid().ToString("N") + ".zip")
  $tmpExtract = Join-Path $env:TEMP ("opencode-piper-tts-" + [guid]::NewGuid().ToString("N"))
  Invoke-WebRequest -Uri "$repoUrl/archive/refs/heads/main.zip" -OutFile $zip -UseBasicParsing -TimeoutSec 120
  Expand-Archive -LiteralPath $zip -DestinationPath $tmpExtract -Force
  Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
  $source = (Get-ChildItem -LiteralPath $tmpExtract -Directory | Select-Object -First 1).FullName
}

# Plugin-Dateien installieren
if (-not (Test-Path -LiteralPath $InstallDir)) { New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null }
if ([IO.Path]::GetFullPath($source) -ne [IO.Path]::GetFullPath($InstallDir)) {
  foreach ($f in 'plugin.toml','init.js','say.ps1','voices.ps1','setup.ps1','README.md','LICENSE') {
    if (Test-Path -LiteralPath (Join-Path $source $f)) { Copy-Item (Join-Path $source $f) (Join-Path $InstallDir $f) -Force }
  }
  foreach ($d in 'lib','locales','tests') {
    $sd = Join-Path $source $d
    if (Test-Path -LiteralPath $sd) {
      $td = Join-Path $InstallDir $d
      if (-not (Test-Path -LiteralPath $td)) { New-Item -ItemType Directory -Force -Path $td | Out-Null }
      Copy-Item (Join-Path $sd '*') $td -Force
    }
  }
}
[Console]::Out.WriteLine("Plugin installiert: $InstallDir")

# Piper + Stimme installieren
if (-not $SkipDeps) {
  $setup = Join-Path $InstallDir 'setup.ps1'
  $args = @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File', $setup, '-Piper', $Piper, '-Model', $Model, '-VoiceId', $VoiceId)
  if ($Force) { $args += '-Force' }
  & powershell.exe @args
  if ($LASTEXITCODE -ne 0) { throw "setup.ps1 fehlgeschlagen (Exit $LASTEXITCODE)" }
}

# opencode.json aktualisieren
if (-not $NoConfig) {
  $cfgDir = Join-Path $env:USERPROFILE '.config\opencode'
  if (-not (Test-Path -LiteralPath $cfgDir)) { New-Item -ItemType Directory -Force -Path $cfgDir | Out-Null }
  $cfgPath = Join-Path $cfgDir 'opencode.json'
  $cfg = $null
  if (Test-Path -LiteralPath $cfgPath) {
    Copy-Item $cfgPath ($cfgPath + '.bak') -Force
    try { $cfg = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $cfg = $null }
  }
  if ($null -eq $cfg) { $cfg = [pscustomobject]@{} }
  if (-not ($cfg.PSObject.Properties.Name -contains 'plugins')) {
    $cfg | Add-Member -MemberType NoteProperty -Name 'plugins' -Value @()
  }
  $newList = @()
  foreach ($p in @($cfg.plugins)) {
    $pkg = if ($p -is [string]) { $p } else { $p.package }
    if ($pkg -and ($pkg -ne $InstallDir) -and ($pkg -notmatch 'opencode-piper-tts$')) { $newList += $p }
  }
  $entry = [ordered]@{
    package = $InstallDir
    options = [ordered]@{
      piper = $Piper
      model = $Model
      script = (Join-Path $InstallDir 'say.ps1')
      speed = 1.0
      maxChunkChars = 320
      auto = $true
    }
  }
  $newList += $entry
  $cfg.plugins = $newList
  $json = $cfg | ConvertTo-Json -Depth 20
  [IO.File]::WriteAllText($cfgPath, $json, (New-Object Text.UTF8Encoding($false)))
  [Console]::Out.WriteLine("Konfiguration aktualisiert: $cfgPath (Backup: opencode.json.bak)")
}

if ($tmpExtract -and (Test-Path -LiteralPath $tmpExtract)) { Remove-Item -LiteralPath $tmpExtract -Recurse -Force -ErrorAction SilentlyContinue }
[Console]::Out.WriteLine('')
[Console]::Out.WriteLine('Fertig. Naechster Schritt: OpenCode Desktop neu starten oder unter Einstellungen -> Extensions -> Plugins -> piper-voice auf Reload und die process-Freigabe bestaetigen.')
exit 0
