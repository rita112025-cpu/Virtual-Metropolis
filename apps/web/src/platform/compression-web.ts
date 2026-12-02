// gzip for browsers (and Worker) via the native CompressionStream API. Structurally implements
// sim-core's save `Compressor`; no third-party dependency.

export class DecompressedTooLargeError extends RangeError {
  override readonly name = 'DecompressedTooLargeError';
}

function sourceOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  // slice() yields a Uint8Array over a fresh, non-shared ArrayBuffer, which every Blob typing accepts.
  return new Blob([bytes.slice().buffer]).stream();
}

/** Reads a stream to the end, aborting as soon as more than maxBytes have been produced. */
async function collect(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new DecompressedTooLargeError(`decompressed size exceeds ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/** Both streams consume Uint8Array chunks; the DOM typings declare the wider BufferSource for their writable side. */
function asPair(s: CompressionStream | DecompressionStream): ReadableWritablePair<Uint8Array, Uint8Array> {
  return s as unknown as ReadableWritablePair<Uint8Array, Uint8Array>;
}

export const webGzip = {
  compress: (bytes: Uint8Array): Promise<Uint8Array> =>
    collect(sourceOf(bytes).pipeThrough(asPair(new CompressionStream('gzip'))), Number.MAX_SAFE_INTEGER),
  decompress: (bytes: Uint8Array, maxBytes: number): Promise<Uint8Array> => {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) return Promise.reject(new RangeError(`maxBytes ${maxBytes} must be a non-negative safe integer`));
    return collect(sourceOf(bytes).pipeThrough(asPair(new DecompressionStream('gzip'))), maxBytes);
  },
};
