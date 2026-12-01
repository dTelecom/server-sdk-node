/**
 * Opus decoder: libopus compiled to WASM (the build shipped in the opusscript package, through the SDK's own
 * binding in opus-wasm.ts).
 *
 * @discordjs/opus v0.9.0 segfaults when decoding SILK or hybrid mode
 * Opus frames (TOC configs < 16). WebRTC browsers switch to these modes
 * when bitrate estimation drops below ~52kbps. The WASM build handles
 * all Opus modes correctly and cannot segfault. The encoder uses it too.
 */

import { createLogger } from '../utils/logger';
import { OPUS_SAMPLE_RATE, OPUS_FRAME_SIZE } from './opus-encoder';
import { OpusCodec } from './opus-wasm';

const log = createLogger('OpusDecoder');

export class OpusDecoder {
  private decoder: OpusCodec | null;
  private readonly channels: number;

  /**
   * Create an Opus decoder.
   * @param sampleRate Must be 48000 (Opus native rate)
   * @param channels Number of channels (1 = mono, 2 = stereo)
   */
  constructor(sampleRate: number = OPUS_SAMPLE_RATE, channels: number = 1) {
    if (sampleRate !== OPUS_SAMPLE_RATE) {
      throw new Error(`Opus decoder requires ${OPUS_SAMPLE_RATE}Hz, got ${sampleRate}Hz`);
    }
    this.channels = channels;

    this.decoder = new OpusCodec(sampleRate, channels);

    log.debug(`Created Opus decoder: ${sampleRate}Hz, ${channels}ch`);
  }

  /**
   * Decode an Opus frame to PCM16.
   * @param opus Opus-encoded bytes
   * @returns PCM16 samples as Buffer (OPUS_FRAME_SIZE * channels * 2 bytes)
   */
  decode(opus: Buffer): Buffer {
    if (!this.decoder) throw new Error('Opus decoder destroyed');
    return this.decoder.decode(opus);
  }

  /**
   * Decode an Opus frame to Int16Array.
   * @param opus Opus-encoded bytes
   * @returns PCM16 samples
   */
  decodeToInt16Array(opus: Buffer): Int16Array {
    const decoded = this.decode(opus);
    return new Int16Array(
      decoded.buffer,
      decoded.byteOffset,
      decoded.byteLength / 2,
    );
  }

  /** Generate a silence frame (packet loss concealment) */
  decodeMissing(): Buffer {
    return Buffer.alloc(OPUS_FRAME_SIZE * this.channels * 2);
  }

  /** Clean up resources */
  destroy(): void {
    this.decoder?.free();
    this.decoder = null;
  }
}
