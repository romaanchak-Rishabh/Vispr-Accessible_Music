export type HapticKind = 'light' | 'medium' | 'heavy' | 'selection' | 'success' | 'warning';

const PATTERNS: Record<HapticKind, number | number[]> = {
  light: 8,
  medium: 14,
  heavy: 24,
  selection: 6,
  success: [10, 30, 10],
  warning: [18, 40, 18],
};

/**
 * Best-effort vibration feedback on devices that support it (Android Chrome, etc.).
 * iOS Safari has no Vibration API, so this is a safe no-op there.
 */
export function haptic(kind: HapticKind = 'light'): void {
  try {
    if (typeof navigator === 'undefined') return;
    if (typeof navigator.vibrate !== 'function') return;
    navigator.vibrate(PATTERNS[kind]);
  } catch {
    // Ignore unsupported / blocked vibration calls.
  }
}
