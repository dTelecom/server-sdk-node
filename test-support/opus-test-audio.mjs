// Deterministic PCM16 test audio, in integer arithmetic only so every platform produces the same bytes.
// Shared by tests/opus-codec.test.ts and opus-golden.mjs.

/** @returns {Buffer[]} `count` frames of `samples` samples per channel, little-endian PCM16, interleaved. */
export function testFrames(count, samples, channels = 1, seed = 7) {
  let state = seed;
  const noise = () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >> 8) % 4001 - 2000;
  };
  const triangle = (phase, period) => {
    const position = phase % period;
    const half = period >> 1;
    return Math.trunc(((position < half ? position : period - position) * 2 - half) * 12000 / half);
  };
  const frames = [];
  for (let frame = 0; frame < count; frame++) {
    const pcm = Buffer.alloc(samples * channels * 2);
    for (let i = 0; i < samples; i++) {
      for (let channel = 0; channel < channels; channel++) {
        const period = 40 + (frame % 9) * 12 + channel * 6;
        pcm.writeInt16LE(triangle(frame * samples + i, period) + noise(), (i * channels + channel) * 2);
      }
    }
    frames.push(pcm);
  }
  return frames;
}
