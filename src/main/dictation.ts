import { execFile, type ChildProcess } from "node:child_process";
import { join } from "node:path";

// The script is fixed. Draft text never enters the shell or leaves the device.
const recognizePhrase = `
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$recognizer = [System.Speech.Recognition.SpeechRecognitionEngine]::new()
try {
  $recognizer.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
  $recognizer.SetInputToDefaultAudioDevice()
  $result = $recognizer.Recognize([TimeSpan]::FromSeconds(10))
  if ($result) { [Console]::Write($result.Text) }
} finally { $recognizer.Dispose() }
`;

let active: ChildProcess | undefined;

export function cancelDictation() {
  active?.kill();
  active = undefined;
}

export async function dictate(): Promise<string> {
  if (process.platform !== "win32") throw new Error("Voice typing requires Windows.");
  if (active) throw new Error("Voice typing is already active.");
  const executable = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return new Promise((resolve, reject) => {
    const child = execFile(executable, ["-NoProfile", "-NonInteractive", "-Command", recognizePhrase],
      { windowsHide: true, encoding: "utf8", timeout: 45000 },
      (error, stdout) => {
        if (active === child) active = undefined;
        if (error) reject(new Error("Voice typing stopped. Check the default microphone and Windows speech language."));
        else if (!stdout.trim()) reject(new Error("No speech detected. Try again."));
        else resolve(stdout.trim());
      });
    active = child;
  });
}
