// ZIP and gzip use the same raw DEFLATE payload. Older Chromium can read the gzip envelope.
export function gzipParts(payload, size, checksum) {
  const header = Uint8Array.of(31, 139, 8, 0, 0, 0, 0, 0, 0, 255);
  const footer = new DataView(new ArrayBuffer(8));
  footer.setUint32(0, checksum, true);
  footer.setUint32(4, size, true);
  return [header, payload, footer.buffer];
}
