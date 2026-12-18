import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AudioFrame } from '../src/audio/audio-frame';
import { AudioSource } from '../src/audio/audio-source';
import { OpusCodec, OPUS_SET_BITRATE, OPUS_SET_DTX } from '../src/audio/opus-wasm';
// Plain JavaScript helper shared with test-support/opus-golden.mjs.
import { testFrames } from '../test-support/opus-test-audio.mjs';

const FRAME = 960;

/** A codec set up as OpusEncoder does it: AUDIO, 64 kbps, DTX on. */
function codec(channels = 1): OpusCodec {
  const created = new OpusCodec(48000, channels);
  created.encoderCtl(OPUS_SET_BITRATE, 64000);
  created.encoderCtl(OPUS_SET_DTX, 1);
  return created;
}

function hashes(channels: number) {
  const one = codec(channels);
  const packets = createHash('sha256');
  const pcm = createHash('sha256');
  for (const frame of testFrames(200, FRAME, channels) as Buffer[]) {
    const packet = one.encode(frame, FRAME);
    packets.update(packet);
    pcm.update(one.decode(packet));
  }
  one.free();
  return { packets: packets.digest('hex'), pcm: pcm.digest('hex') };
}

describe('OpusCodec', () => {
  // Constants from test-support/opus-golden.mjs: the opusscript wrapper with a single codec in the process.
  it('produces the same packets and PCM as the opusscript wrapper, mono', () => {
    expect(hashes(1)).toEqual({
      packets: 'e9dda2db1c474ba4661c7e643a0dec4414ddf402be217b22158b2fb673b76985',
      pcm: '40cda2f07925c7172a72e35060a35b007946ade8b9165257ce0e87b457275030',
    });
  });

  it('produces the same packets and PCM as the opusscript wrapper, stereo', () => {
    expect(hashes(2)).toEqual({
      packets: '7d1eb3d2a5f3d280089e2ffcd1c43929354a1573e91c5cbc2d69b1d221de2074',
      pcm: 'f727e63f3a4ffebbcebd5d6992756f493ef90248d460d5522684de82be080473',
    });
  });

  it('keeps 40 concurrent codecs independent while codecs come and go', { timeout: 15_000 }, () => {
    // Every codec is fed the same audio from its own first frame, so at any age its packet and its decoded PCM
    // must equal what a codec alone in the process produced. Any write into another codec's memory breaks that.
    const LIFETIME = 120;
    const frames = testFrames(LIFETIME, FRAME) as Buffer[];
    const alone = codec();
    const expected = frames.map(frame => {
      const packet = alone.encode(frame, FRAME);
      return { packet, pcm: alone.decode(packet) };
    });
    alone.free();

    let seed = 11;
    const random = (limit: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return (seed >> 8) % limit;
    };
    const live: { codec: OpusCodec; age: number }[] = [];
    let created = 0;
    let wrong = 0;
    for (let tick = 0; tick < 900; tick++) {
      while (live.length < 40) {
        live.push({ codec: codec(), age: 0 });
        created++;
      }
      for (const entry of live) {
        const packet = entry.codec.encode(frames[entry.age], FRAME);
        const pcm = entry.codec.decode(packet);
        if (!packet.equals(expected[entry.age].packet) || !pcm.equals(expected[entry.age].pcm)) wrong++;
        entry.age++;
      }
      // A caller leaves every third tick; a codec that has played all its audio leaves too.
      if (tick % 3 === 2) live.splice(random(live.length), 1)[0].codec.free();
      for (let i = live.length - 1; i >= 0; i--) {
        if (live[i].age === LIFETIME) live.splice(i, 1)[0].codec.free();
      }
    }
    for (const entry of live) entry.codec.free();
    expect(created).toBeGreaterThan(300);
    expect(wrong).toBe(0);
  });

  it('keeps working after the shared heap grows', () => {
    const frames = testFrames(3, FRAME) as Buffer[];
    const alone = codec();
    const expected = frames.map(frame => alone.encode(frame, FRAME));
    alone.free();

    // 300 codecs need about 40 MB; the heap starts at 16 MB.
    const first = codec();
    expect(first.encode(frames[0], FRAME).equals(expected[0])).toBe(true);
    const many = Array.from({ length: 300 }, () => codec());
    expect(first.encode(frames[1], FRAME).equals(expected[1])).toBe(true);
    expect(many[299].encode(frames[0], FRAME).equals(expected[0])).toBe(true);
    expect(first.decode(expected[2]).length).toBe(FRAME * 2);
    for (const one of [first, ...many]) one.free();
  });

  it('encodes and decodes 60 ms frames', () => {
    const one = codec();
    const [frame] = testFrames(1, 2880) as Buffer[];
    const pcm = one.decode(one.encode(frame, 2880));
    expect(pcm.length).toBe(2880 * 2);
    let energy = 0;
    for (let i = 0; i < pcm.length; i += 2) energy += Math.abs(pcm.readInt16LE(i));
    expect(energy / 2880).toBeGreaterThan(1000);
    one.free();
  });

  it('rejects input that does not fit its blocks', () => {
    const one = codec();
    expect(() => one.encode(Buffer.alloc(FRAME * 2 - 2), FRAME)).toThrow(/expected 1920 bytes/);
    expect(() => one.encode(Buffer.alloc(5760 * 2), 5760)).toThrow(/at most 2880 samples/);
    expect(() => one.decode(Buffer.alloc(3829))).toThrow(/at most 3828 bytes/);
    // Still usable after a rejected call.
    expect(one.encode(Buffer.alloc(FRAME * 2), FRAME).length).toBeGreaterThan(0);
    one.free();
  });

  it('throws after free and tolerates a second free', () => {
    const one = codec();
    one.free();
    one.free();
    expect(() => one.encode(Buffer.alloc(FRAME * 2), FRAME)).toThrow('Opus codec destroyed');
    expect(() => one.decode(Buffer.from([0xf8, 0xff, 0xfe]))).toThrow('Opus codec destroyed');
    expect(() => one.encoderCtl(OPUS_SET_DTX, 1)).toThrow('Opus codec destroyed');
  });
});

describe('AudioSource', () => {
  it('creates no encoder for frames captured after destroy', async () => {
    const source = new AudioSource(48000, 1);
    const packets: Buffer[] = [];
    source.onEncodedFrame = packet => packets.push(packet);
    await source.captureFrame(AudioFrame.create(48000, 1, FRAME));
    expect(packets).toHaveLength(1);

    source.destroy();
    await source.captureFrame(AudioFrame.create(48000, 1, FRAME));
    source.flush();
    expect((source as unknown as { encoder: unknown }).encoder).toBeNull();
    expect(packets).toHaveLength(1);
  });
});
