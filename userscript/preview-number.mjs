// These two display formats are used only by the Chinese orb preview. Keep them local to the toolbox.
export function createPreviewNumberFormat(compact = false) {
  let attempted = false, native;
  return {
    format(value) {
      if (!attempted) {
        attempted = true;
        try {
          const Format = globalThis.Intl && globalThis.Intl.NumberFormat;
          if (typeof Format === 'function') {
            const candidate = compact
              ? new Format('zh-CN', { notation: 'compact', maximumSignificantDigits: 3, useGrouping: false })
              : new Format('zh-CN');
            // Some older implementations silently ignore compact notation or the requested locale.
            if (typeof candidate.format === 'function' && (!compact || candidate.format(10000) === '1万')) native = candidate;
          }
        } catch (_) { /* The game engine can omit Intl or parts of its locale data. */ }
      }
      if (native) {
        try { return native.format(value); }
        catch (_) { native = undefined; }
      }
      const n = Number(value);
      if (!Number.isFinite(n)) return String(n);
      const abs = Math.abs(n);
      const sign = n < 0 || Object.is(n, -0) ? '-' : '';
      if (compact && abs >= 10000) {
        const rounded = Number(abs.toPrecision(3));
        const unit = rounded >= 1e12 ? [1e12, '万亿'] : rounded >= 1e8 ? [1e8, '亿'] : [1e4, '万'];
        return sign + String(Number((rounded / unit[0]).toPrecision(3))) + unit[1];
      }
      const decimal = String(Number(abs.toFixed(3)));
      if (decimal.includes('e')) return sign + decimal;
      const parts = decimal.split('.');
      parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      return sign + parts.join('.');
    },
  };
}
