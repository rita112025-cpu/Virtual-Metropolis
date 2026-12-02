// gzip for Node hosts (headless CLI, tests). Structurally implements sim-core's save `Compressor`.

import { gunzip, gzip } from 'node:zlib';

function toBytes(out: Buffer): Uint8Array {
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

export const nodeGzip = {
  compress: (bytes: Uint8Array): Promise<Uint8Array> =>
    new Promise((resolve, reject) => gzip(bytes, (err, out) => (err ? reject(err) : resolve(toBytes(out))))),

  /** Rejects with ERR_BUFFER_TOO_LARGE once the output would exceed maxBytes; zlib stops inflating there. */
  decompress: (bytes: Uint8Array, maxBytes: number): Promise<Uint8Array> =>
    new Promise((resolve, reject) => {
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
        reject(new RangeError(`maxBytes ${maxBytes} must be a non-negative safe integer`));
        return;
      }
      // zlib requires maxOutputLength >= 1; an empty payload is still accepted when maxBytes is 0.
      gunzip(bytes, { maxOutputLength: Math.max(1, maxBytes) }, (err, out) => {
        if (err) reject(err);
        else if (out.byteLength > maxBytes) reject(new RangeError(`decompressed size exceeds ${maxBytes} bytes`));
        else resolve(toBytes(out));
      });
    }),
};
