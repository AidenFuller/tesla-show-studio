// Tesla's show file: FSEQ v2.0, uncompressed, 200 channels.
import { CHANNELS, STEP } from './render';

export function writeFseq(frames: Uint8Array, n: number, media: string): Uint8Array<ArrayBuffer> {
  const name = new TextEncoder().encode(media + '\0'), start = Math.ceil((32 + 4 + name.length) / 4) * 4;
  const out = new Uint8Array(start + frames.length), v = new DataView(out.buffer);
  out.set(new TextEncoder().encode('PSEQ'));
  v.setUint16(4, start, true); out[6] = 0; out[7] = 2; v.setUint16(8, 32, true);
  v.setUint32(10, CHANNELS, true); v.setUint32(14, n, true); out[18] = STEP;
  v.setBigUint64(24, BigInt(Date.now()) * 1000n, true);
  v.setUint16(32, 4 + name.length, true); out.set([109, 102], 34); out.set(name, 36);
  out.set(frames, start);
  return out;
}
export function readFseq(b: Uint8Array): { frames: Uint8Array; n: number; channels: number } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b[0] !== 80 || b[1] !== 83 || b[2] !== 69 || b[3] !== 81) throw new Error('Not an FSEQ file.');
  if (b[7] !== 2 || (b[20]! & 15) !== 0) throw new Error('Only V2 Uncompressed files can be opened.');
  const start = v.getUint16(4, true), channels = v.getUint32(10, true), n = v.getUint32(14, true);
  return { frames: b.subarray(start, start + channels * n), n, channels };
}
