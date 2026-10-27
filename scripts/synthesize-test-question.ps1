# Produces a known speech fixture directly to a file; never opens a microphone or speaker.
param([string]$Text = 'What is a hash map?', [ValidatePattern('^[a-zA-Z0-9-]+\.wav$')][string]$FileName = 'live-question.wav')
$taskFixtureDirectory = Join-Path $PSScriptRoot '..\tests\fixtures'
$null = New-Item -ItemType Directory -Force -Path $taskFixtureDirectory
$taskSpeechPath = [System.IO.Path]::GetFullPath((Join-Path $taskFixtureDirectory $FileName))
$taskVoice = New-Object -ComObject SAPI.SpVoice
$taskStream = New-Object -ComObject SAPI.SpFileStream
$taskFormat = New-Object -ComObject SAPI.SpAudioFormat
try {
  $taskFormat.Type = 18 # 16 kHz, 16-bit, mono PCM
  $taskStream.Format = $taskFormat
  $taskStream.Open($taskSpeechPath, 3, $false)
  $taskVoice.AudioOutputStream = $taskStream
  $null = $taskVoice.Speak($Text)
  $taskStream.Close()
} finally {
  $null = [System.Runtime.InteropServices.Marshal]::ReleaseComObject($taskVoice)
  $null = [System.Runtime.InteropServices.Marshal]::ReleaseComObject($taskStream)
  $null = [System.Runtime.InteropServices.Marshal]::ReleaseComObject($taskFormat)
}
Write-Output 'Synthetic speech fixture ready (16 kHz mono PCM16).'
