export declare const webGzip: {
    compress: (bytes: Uint8Array) => Promise<Uint8Array>;
    decompress: (bytes: Uint8Array) => Promise<Uint8Array>;
};
