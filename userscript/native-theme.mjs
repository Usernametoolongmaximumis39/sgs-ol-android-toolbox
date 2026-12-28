import { DEFAULT_NATIVE_PALETTE } from '@toolbox/src/ui/native-theme.js';

// Remake overlays only need a stable palette. Theme switching stays on the panel CSS.
export function createRemakeNativeTheme() {
  return {
    palette: DEFAULT_NATIVE_PALETTE,
    watch(paint) {
      paint?.(DEFAULT_NATIVE_PALETTE);
      return () => {};
    },
  };
}
