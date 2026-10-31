// Complete WAV files per REST request, never fragments of a MediaRecorder container.
export function encodePcm16(samples: Float32Array): Uint8Array {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  samples.forEach((sample, index) => {
    const clamped = Number.isFinite(sample)
      ? Math.max(-1, Math.min(1, sample))
      : 0;
    view.setInt16(
      index * 2,
      Math.round(clamped * (clamped < 0 ? 32768 : 32767)),
      true,
    );
  });
  return bytes;
}
export function encodeWav(
  samples: Float32Array,
  sampleRate = 16000,
): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const write = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(offset + i, s.charCodeAt(i));
  };
  write(0, "RIFF");
  v.setUint32(4, bytes.length - 8, true);
  write(8, "WAVE");
  write(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  write(36, "data");
  v.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => {
    const clamped = Number.isFinite(s) ? Math.max(-1, Math.min(1, s)) : 0;
    v.setInt16(
      44 + i * 2,
      Math.round(clamped * (clamped < 0 ? 32768 : 32767)),
      true,
    );
  });
  return bytes;
}
export function validateWav(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 44 || bytes.byteLength > 640044) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const label = (start: number, n: number) =>
    String.fromCharCode(...bytes.slice(start, start + n));
  return (
    label(0, 4) === "RIFF" &&
    label(8, 4) === "WAVE" &&
    label(12, 4) === "fmt " &&
    label(36, 4) === "data" &&
    view.getUint32(4, true) === bytes.length - 8 &&
    view.getUint32(16, true) === 16 &&
    view.getUint16(20, true) === 1 &&
    view.getUint16(22, true) === 1 &&
    view.getUint32(24, true) === 16000 &&
    view.getUint16(34, true) === 16 &&
    view.getUint32(40, true) === bytes.length - 44
  );
}
