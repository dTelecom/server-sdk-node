// Prints the SHA-256 values that tests/opus-codec.test.ts compares against. They come from the opusscript
// package's own wrapper, which is correct while a single codec exists in the process: run this in a fresh process,
// one case per run, and only to regenerate the constants after changing the test audio.
//
//   node test-support/opus-golden.mjs mono
//   node test-support/opus-golden.mjs stereo
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { testFrames } from './opus-test-audio.mjs';

const OpusScript = createRequire(import.meta.url)('opusscript');
const channels = process.argv[2] === 'stereo' ? 2 : 1;
const codec = new OpusScript(48000, channels, OpusScript.Application.AUDIO);
codec.setBitrate(64000);
codec.encoderCTL(4016, 1);
const packets = createHash('sha256');
const pcm = createHash('sha256');
for (const frame of testFrames(200, 960, channels)) {
  const packet = codec.encode(frame, 960);
  packets.update(packet);
  pcm.update(codec.decode(packet));
}
console.log(JSON.stringify({ channels, packets: packets.digest('hex'), pcm: pcm.digest('hex') }));
