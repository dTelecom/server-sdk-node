import assert from 'node:assert/strict';
import { AudioFrame, AudioSource, Room } from '@dtelecom/server-sdk-node';

assert.ok(new Room());

// Six sources at a time, replaced as calls come and go in one process. Every source gets the same audio from its
// own first frame, so its packets must equal those of a source that encodes alone. This fails when codecs share
// memory (0.4.1 and earlier), and it proves that the Opus WASM build resolves from an installed package.
const SAMPLES = 960;
const LIFETIME = 40;
const frames = Array.from({ length: LIFETIME }, (_, index) => {
  const frame = AudioFrame.create(48000, 1, SAMPLES);
  for (let i = 0; i < SAMPLES; i++) frame.data[i] = ((i * (7 + index % 5)) % 200 - 100) * 90;
  return frame;
});

function open() {
  const entry = { source: new AudioSource(48000, 1), packets: [], age: 0 };
  entry.source.onEncodedFrame = encoded => entry.packets.push(encoded);
  return entry;
}

const alone = open();
for (const frame of frames) await alone.source.captureFrame(frame);
alone.source.destroy();
const expected = alone.packets;
assert.equal(expected.length, LIFETIME, 'Expected an encoded Opus packet per frame');
assert.ok(expected[LIFETIME - 1].length > 3, 'Expected audible audio to encode to more than a DTX packet');

const live = [];
let finished = 0;
function close(index) {
  const [entry] = live.splice(index, 1);
  entry.source.destroy();
  assert.deepEqual(entry.packets, expected.slice(0, entry.age), `Source ${finished + 1} encoded differently from a source alone`);
  finished++;
}
try {
  for (let tick = 0; tick < 400; tick++) {
    while (live.length < 6) live.push(open());
    for (const entry of live) await entry.source.captureFrame(frames[entry.age++]);
    if (tick % 4 === 3) close(tick % live.length);
    for (let i = live.length - 1; i >= 0; i--) if (live[i].age === LIFETIME) close(i);
  }
  while (live.length) close(0);
} finally {
  for (const entry of live) entry.source.destroy();
}
assert.ok(finished > 100);
