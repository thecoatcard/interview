// 100 ms PCM chunks; resamples input to 16 kHz mono PCM for Gemini Live.
class LivePcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.chunkSize = Math.round(this.targetRate / 10); // 1600 samples = 100ms at 16kHz
    this.samples = new Float32Array(this.chunkSize);
    this.count = 0;
    this.phase = 0;
    this.lastSample = 0;
    this.ratio = typeof sampleRate === "number" && sampleRate > 0 ? sampleRate / this.targetRate : 1;

    this.port.onmessage = (e) => {
      if (e.data === "reset") {
        this.count = 0;
        this.phase = 0;
        this.lastSample = 0;
      }
    };
  }

  process(inputs) {
    const channels = inputs[0];
    if (!channels || !channels.length || !channels[0] || !channels[0].length) return true;
    const len = channels[0].length;
    const numChannels = channels.length;

    if (this.ratio === 1) {
      // Fast path: direct 1:1 mapping when hardware rate is already 16 kHz
      for (let i = 0; i < len; i++) {
        let sample = 0;
        for (let c = 0; c < numChannels; c++) sample += channels[c][i];
        this.samples[this.count++] = sample / numChannels;
        if (this.count >= this.chunkSize) {
          const copy = this.samples.slice();
          this.port.postMessage({ samples: copy, rate: this.targetRate }, [
            copy.buffer,
          ]);
          this.count = 0;
        }
      }
      return true;
    }

    // Mix channels to mono
    const mono = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      let sample = 0;
      for (let c = 0; c < numChannels; c++) sample += channels[c][i];
      mono[i] = sample / numChannels;
    }

    // Continuous linear resampling to 16 kHz
    let pos = this.phase;
    while (pos < len) {
      let s;
      if (pos < 0) {
        const frac = pos + 1;
        s = this.lastSample * (1 - frac) + mono[0] * frac;
      } else {
        const idx = Math.floor(pos);
        if (idx + 1 < len) {
          const frac = pos - idx;
          s = mono[idx] * (1 - frac) + mono[idx + 1] * frac;
        } else {
          // Reached end of current block; await next block's boundary sample
          break;
        }
      }

      this.samples[this.count++] = s;
      if (this.count >= this.chunkSize) {
        const copy = this.samples.slice();
        this.port.postMessage({ samples: copy, rate: this.targetRate }, [
          copy.buffer,
        ]);
        this.count = 0;
      }

      pos += this.ratio;
    }

    this.phase = pos - len;
    this.lastSample = mono[len - 1];
    return true;
  }
}
registerProcessor("live-pcm-processor", LivePcmProcessor);
