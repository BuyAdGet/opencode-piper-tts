$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $PSScriptRoot
$script = Join-Path $dir 'say.ps1'
$piper = Join-Path $HOME '.local\bin\piper\piper.exe'
$model = Join-Path $HOME '.local\share\piper-voices\de_DE-thorsten-medium.onnx'
if (-not (Test-Path -LiteralPath $model)) {
  $fallback = Get-ChildItem -LiteralPath (Split-Path -Parent $model) -Filter '*.onnx' -File -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($fallback) { $model = $fallback.FullName }
}

function Invoke-Say {
  param([string]$Text, [string]$ModelPath)
  $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Text))
  $psi = New-Object Diagnostics.ProcessStartInfo
  $psi.FileName = 'powershell.exe'
  $psi.Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$script`" -Piper `"$piper`" -Model `"$ModelPath`" -TextB64 $b64 -Speed 1.0 -NoPlay"
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $p = [Diagnostics.Process]::Start($psi)
  $out = $p.StandardOutput.ReadToEnd()
  $err = $p.StandardError.ReadToEnd()
  $p.WaitForExit()
  return @{ Code = $p.ExitCode; Out = $out; Err = $err }
}

$failures = @()
function Check($name, $cond) {
  if ($cond) { Write-Output "PASS  $name" } else { Write-Output "FAIL  $name"; $script:failures += $name }
}

$before = @(Get-ChildItem -LiteralPath $env:TEMP -Filter 'piper-voice-*.wav' -ErrorAction SilentlyContinue).Count
$text = "Größe, Überraschung und Straße: Umlaute funktionieren."
$r = Invoke-Say -Text $text -ModelPath $model
Check 'synthesis exit code 0' ($r.Code -eq 0)
$after = @(Get-ChildItem -LiteralPath $env:TEMP -Filter 'piper-voice-*.wav' -ErrorAction SilentlyContinue).Count
Check 'no temp wav left behind' ($after -eq $before)

$b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text))
$outFile = Join-Path $env:TEMP ("piper-voice-test-" + [guid]::NewGuid().ToString("N") + ".wav")
$psi = New-Object Diagnostics.ProcessStartInfo
$psi.FileName = 'powershell.exe'
$psi.Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$script`" -Piper `"$piper`" -Model `"$model`" -TextB64 $b64 -Speed 1.0 -OutFile `"$outFile`""
$psi.UseShellExecute = $false
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$po = [Diagnostics.Process]::Start($psi)
$null = $po.StandardOutput.ReadToEnd()
$eo = $po.StandardError.ReadToEnd()
$po.WaitForExit()
Check 'OutFile synthesis exit 0' ($po.ExitCode -eq 0)
$okFile = (Test-Path -LiteralPath $outFile) -and ((Get-Item -LiteralPath $outFile).Length -gt 1000)
Check 'OutFile wav written' $okFile
if ($okFile) {
  $bytes = [IO.File]::ReadAllBytes($outFile)
  Check 'OutFile is RIFF/WAVE' (([Text.Encoding]::ASCII.GetString($bytes, 0, 4) -eq 'RIFF') -and ([Text.Encoding]::ASCII.GetString($bytes, 8, 4) -eq 'WAVE'))
}
Remove-Item -LiteralPath $outFile -Force -ErrorAction SilentlyContinue

$bad = Invoke-Say -Text 'Test' -ModelPath (Join-Path $env:TEMP 'does-not-exist.onnx')
Check 'missing model fails' ($bad.Code -ne 0)

if ($failures.Count -gt 0) {
  Write-Output "FAILED: $($failures -join ', ')"
  exit 1
}
Write-Output 'ALL PASS'
exit 0
