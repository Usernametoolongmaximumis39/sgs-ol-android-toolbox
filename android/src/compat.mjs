const microtask = globalThis.queueMicrotask ?? (callback => { void Promise.resolve().then(callback); });

class NativeAbortController {
  constructor() {
    const listeners = new Map();
    const signal = this.signal = {
      aborted: false,
      reason: undefined,
      addEventListener(type, listener, options) {
        if (type === 'abort') listeners.set(listener, options?.once === true);
      },
      removeEventListener(type, listener) {
        if (type === 'abort') listeners.delete(listener);
      },
      throwIfAborted() {
        if (signal.aborted) throw signal.reason;
      },
    };
    this.abort = (reason = Object.assign(new Error('Aborted'), { name: 'AbortError' })) => {
      if (signal.aborted) return;
      signal.aborted = true;
      signal.reason = reason;
      for (const [listener, once] of listeners) {
        if (once) listeners.delete(listener);
        try { listener.call(signal, { type: 'abort', target: signal }); }
        catch (error) { console.error(error); }
      }
    };
  }
}

class NativeTextEncoder {
  encode(value = '') {
    const encoded = encodeURIComponent(String(value).replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd'));
    const octets = encoded.match(/%[\da-f]{2}|./gi) ?? [];
    return Uint8Array.from(octets, octet => octet[0] === '%' ? parseInt(octet.slice(1), 16) : octet.charCodeAt(0));
  }
}

class NativeTextDecoder {
  constructor(_encoding, { fatal = false } = {}) { this.fatal = fatal; }
  decode(value = new Uint8Array()) {
    const bytes = value instanceof ArrayBuffer ? new Uint8Array(value)
      : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    let result = '';
    for (let i = 0; i < bytes.length;) {
      const start = bytes[i++];
      if (start < 0x80) { result += String.fromCharCode(start); continue; }
      const width = start >= 0xc2 && start <= 0xdf ? 2 : start >= 0xe0 && start <= 0xef ? 3 : start >= 0xf0 && start <= 0xf4 ? 4 : 0;
      let point = start & (0x7f >> width), offset = 1;
      for (; offset < width; offset++) {
        const byte = bytes[i];
        if (!(byte >= 0x80 && byte <= 0xbf) || offset === 1 && (start === 0xe0 && byte < 0xa0
          || start === 0xed && byte >= 0xa0 || start === 0xf0 && byte < 0x90 || start === 0xf4 && byte >= 0x90)) break;
        i++;
        point = point * 64 + (byte & 0x3f);
      }
      if (offset === width) result += String.fromCodePoint(point);
      else if (this.fatal) throw new TypeError('Invalid UTF-8');
      else result += '\ufffd';
    }
    return result.replace(/^\ufeff/, '');
  }
}

const AbortController = globalThis.AbortController ?? NativeAbortController;
const TextEncoder = globalThis.TextEncoder ?? NativeTextEncoder;
const TextDecoder = globalThis.TextDecoder ?? NativeTextDecoder;
const structuredClone = globalThis.structuredClone ?? (value => JSON.parse(JSON.stringify(value)));

export { AbortController, TextEncoder, TextDecoder, structuredClone, microtask as queueMicrotask };
