# Produces a known speech fixture directly to a file; never opens a microphone or speaker.
$taskFixtureDirectory = Join-Path $PSScriptRoot '..\tests\fixtures'
$null = New-Item -ItemType Directory -Force -Path $taskFixtureDirectory
$taskSpeechPath = [System.IO.Path]::GetFullPath((Join-Path $taskFixtureDirectory 'live-question.wav'))
$taskVoice = New-Object -ComObject SAPI.SpVoice
$taskStream = New-Object -ComObject SAPI.SpFileStream
$taskFormat = New-Object -ComObject SAPI.SpAudioFormat
try {
  $taskFormat.Type = 18 # 16 kHz, 16-bit, mono PCM
  $taskStream.Format = $taskFormat
  $taskStream.Open($taskSpeechPath, 3, $false)
  $taskVoice.AudioOutputStream = $taskStream
  $null = $taskVoice.Speak('What is a hash map?')
  $taskStream.Close()
} finally {
  $null = [System.Runtime.InteropServices.Marshal]::ReleaseComObject($taskVoice)
  $null = [System.Runtime.InteropServices.Marshal]::ReleaseComObject($taskStream)
  $null = [System.Runtime.InteropServices.Marshal]::ReleaseComObject($taskFormat)
}
Write-Output 'Synthetic speech fixture ready (16 kHz mono PCM16).'
