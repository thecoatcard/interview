import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
type Processor = {
  process: (input: Float32Array[][]) => boolean;
  port: {
    postMessage: (message: { samples: Float32Array; rate: number }) => void;
    onmessage: (event: { data: string }) => void;
  };
};
function processor(_seconds: number) {
  let Constructor: new (options: {
    processorOptions: { seconds: number };
  }) => Processor;
  runInNewContext(readFileSync("public/audio-worklet.js", "utf8"), {
    sampleRate: 16000,
    Float32Array,
    AudioWorkletProcessor: class {
      port = { postMessage() {}, onmessage() {} };
    },
    registerProcessor: (_name: string, value: typeof Constructor) => {
      Constructor = value;
    },
  });
  return new Constructor!({ processorOptions: { seconds: 0.1 } });
}
it("worklet mixes channels and emits a bounded 100ms PCM chunk", () => {
  const p = processor(4);
  const output: { samples: Float32Array; rate: number }[] = [];
  p.port.postMessage = (m) => output.push(m);
  const first = new Float32Array(128).fill(0.5);
  const second = new Float32Array(128).fill(0.1);
  for (let i = 0; i < 500; i++) p.process([[first, second]]);
  expect(output).toHaveLength(40);
  expect(output[0].samples).toHaveLength(1600);
  expect(output[0].samples[0]).toBeCloseTo(0.3);
  expect(output[0].rate).toBe(16000);
});
it("worklet preserves silence for server VAD and clears partial audio on Pause", () => {
  const p = processor(0.1);
  const output: unknown[] = [];
  p.port.postMessage = (m) => output.push(m);
  for (let i = 0; i < 13; i++) p.process([[new Float32Array(128)]]);
  expect(output).toHaveLength(1);
  p.port.onmessage({ data: "reset" });
  for (let i = 0; i < 12; i++) p.process([[new Float32Array(128)]]);
  expect(output).toHaveLength(1);
});
