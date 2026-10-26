// 100 ms PCM chunks; audio engine performs real 16 kHz resampling before this worklet.
class LivePcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Float32Array(Math.round(sampleRate / 10));
    this.count = 0;
    this.port.onmessage = (e) => {
      if (e.data === "reset") this.count = 0;
    };
  }
  process(inputs) {
    const channels = inputs[0];
    if (!channels?.length) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let sample = 0;
      for (const channel of channels) sample += channel[i] / channels.length;
      this.samples[this.count++] = sample;
      if (this.count === this.samples.length) {
        const copy = this.samples.slice();
        this.port.postMessage({ samples: copy, rate: sampleRate }, [
          copy.buffer,
        ]);
        this.count = 0;
      }
    }
    return true;
  }
}
registerProcessor("live-pcm-processor", LivePcmProcessor);
