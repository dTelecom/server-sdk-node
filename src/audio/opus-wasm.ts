/**
 * Binding to libopus compiled to WASM: the build that ships in the `opusscript` package, used without that
 * package's own JavaScript wrapper.
 *
 * The wrapper (`opusscript/index.js`, 0.1.1) creates its PCM views with `HEAPU16.subarray(ptr, ptr + len)`. Those
 * arguments are element indices, so the views start at byte 2 × ptr, outside the block the instance allocated. All
 * instances share one WASM heap, so with several codecs alive one call's audio overwrote another call's codec state
 * (`celt … !celt_isnan` aborts, "Bad argument", "memory access out of bounds"). Its views also went stale when the
 * heap grew, and its PCM blocks were too small for 40 and 60 ms packets.
 *
 * Here every codec reads and writes only inside its own blocks, and heap views are taken from the module on each
 * call, so they stay valid after the heap grows.
 */

interface OpusHandler {
  _encode(input: number, pcmBytes: number, output: number, frameSize: number): number;
  _decode(input: number, packetBytes: number, output: number): number;
  _encoder_ctl(request: number, value: number): number;
}

interface OpusModule {
  HEAPU8: Uint8Array;
  HEAPU16: Uint16Array;
  _malloc(bytes: number): number;
  _free(pointer: number): void;
  OpusScriptHandler: {
    new (sampleRate: number, channels: number, application: number): OpusHandler;
    destroy_handler(handler: OpusHandler): void;
  };
}

/** `OPUS_APPLICATION_AUDIO` */
export const OPUS_APPLICATION_AUDIO = 2049;
/** `OPUS_SET_BITRATE_REQUEST` */
export const OPUS_SET_BITRATE = 4002;
/** `OPUS_SET_DTX_REQUEST` */
export const OPUS_SET_DTX = 4016;

/** Longest frame one `opus_encode` call accepts: 60 ms at 48 kHz, in samples per channel. */
const MAX_ENCODE_SAMPLES = 2880;
/** Longest packet `opus_decode` can return: 120 ms at 48 kHz, in samples per channel. */
const MAX_DECODE_SAMPLES = 5760;
/** Largest Opus packet: three 1276-byte frames. */
const MAX_PACKET_BYTES = 1276 * 3;
/**
 * The handler keeps PCM one byte per 16-bit slot. Encoding B bytes of PCM writes 2 × B bytes and reads up to
 * 4 × B; decoding N samples writes 4 × N bytes per channel. Both are at most 23040 bytes per channel.
 */
const PCM_BLOCK_BYTES = MAX_DECODE_SAMPLES * 4;

const OPUS_ERRORS: Record<number, string> = {
  [-1]: 'Bad argument',
  [-2]: 'Buffer too small',
  [-3]: 'Internal error',
  [-4]: 'Invalid packet',
  [-5]: 'Unimplemented',
  [-6]: 'Invalid state',
  [-7]: 'Memory allocation fail',
};

let opusModule: OpusModule | null = null;

function loadModule(): OpusModule {
  if (!opusModule) {
    // The factory instantiates the WASM synchronously. One module, and so one heap, serves the whole process.
    opusModule = require('opusscript/build/opusscript_native_wasm.js')() as OpusModule;
  }
  return opusModule;
}

function opusError(action: string, code: number): Error {
  return new Error(`${action} error: ${OPUS_ERRORS[code] ?? code}`);
}

/** One libopus encoder and decoder pair with its own input and output blocks. */
export class OpusCodec {
  private readonly native: OpusModule;
  private handler: OpusHandler | null;
  private readonly channels: number;
  private readonly inPcm: number;
  private readonly outPacket: number;
  private readonly inPacket: number;
  private readonly outPcm: number;

  constructor(sampleRate: number, channels: number, application: number = OPUS_APPLICATION_AUDIO) {
    if (channels !== 1 && channels !== 2) throw new Error(`Opus supports 1 or 2 channels, got ${channels}`);
    this.native = loadModule();
    this.channels = channels;
    this.handler = new this.native.OpusScriptHandler(sampleRate, channels, application);
    this.inPcm = this.native._malloc(PCM_BLOCK_BYTES * channels);
    this.outPacket = this.native._malloc(MAX_PACKET_BYTES);
    this.inPacket = this.native._malloc(MAX_PACKET_BYTES);
    this.outPcm = this.native._malloc(PCM_BLOCK_BYTES * channels);
    if (!this.inPcm || !this.outPacket || !this.inPacket || !this.outPcm) {
      this.free();
      throw new Error('Opus codec: out of memory');
    }
  }

  /**
   * Encode one frame.
   * @param pcm Little-endian PCM16, exactly `frameSize × channels` samples.
   * @param frameSize Samples per channel (2.5 to 60 ms at the codec's sample rate).
   */
  encode(pcm: Uint8Array, frameSize: number): Buffer {
    const handler = this.live();
    if (frameSize > MAX_ENCODE_SAMPLES || pcm.length !== frameSize * this.channels * 2) {
      throw new Error(`Opus encode: expected ${frameSize * this.channels * 2} bytes of PCM16 for a frame of at most ${MAX_ENCODE_SAMPLES} samples, got ${pcm.length}`);
    }
    // One byte per 16-bit slot, as the handler expects; it packs them into samples in place.
    this.native.HEAPU16.set(pcm, this.inPcm >> 1);
    const length = handler._encode(this.inPcm, pcm.length, this.outPacket, frameSize);
    if (length < 0) throw opusError('Encode', length);
    return Buffer.from(this.native.HEAPU8.subarray(this.outPacket, this.outPacket + length));
  }

  /** Decode one packet to little-endian PCM16 (interleaved when stereo). */
  decode(packet: Uint8Array): Buffer {
    const handler = this.live();
    if (packet.length > MAX_PACKET_BYTES) {
      throw new Error(`Opus decode: a packet is at most ${MAX_PACKET_BYTES} bytes, got ${packet.length}`);
    }
    this.native.HEAPU8.set(packet, this.inPacket);
    const samples = handler._decode(this.inPacket, packet.length, this.outPcm);
    if (samples < 0) throw opusError('Decode', samples);
    // The handler leaves one byte per 16-bit slot; copying the slots into a Buffer keeps their low bytes.
    const start = this.outPcm >> 1;
    return Buffer.from(this.native.HEAPU16.subarray(start, start + samples * this.channels * 2));
  }

  /** Apply an encoder CTL, for example `OPUS_SET_BITRATE` or `OPUS_SET_DTX`. */
  encoderCtl(request: number, value: number): void {
    const result = this.live()._encoder_ctl(request, value);
    if (result < 0) throw opusError('Encoder CTL', result);
  }

  /** Release the codec and its blocks. Safe to call more than once. */
  free(): void {
    if (!this.handler) return;
    this.native.OpusScriptHandler.destroy_handler(this.handler);
    this.handler = null;
    for (const pointer of [this.inPcm, this.outPacket, this.inPacket, this.outPcm]) {
      if (pointer) this.native._free(pointer);
    }
  }

  private live(): OpusHandler {
    if (!this.handler) throw new Error('Opus codec destroyed');
    return this.handler;
  }
}
