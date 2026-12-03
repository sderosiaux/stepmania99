// ============================================================================
// Key labels that follow the keyboard layout.
//
// Hotkeys are bound to physical keys (`KeyboardEvent.code`), so the arcade's
// `KeyQ` is the key labelled A on an AZERTY keyboard. A label printed on screen
// has to name what is written on the player's key: the Keyboard Map API gives
// it where the browser has it (Chromium, so the desktop app), the US label
// otherwise.
// ============================================================================

type LayoutMap = { get(code: string): string | undefined };
type KeyboardApi = { getLayoutMap(): Promise<LayoutMap> };

let layout: LayoutMap | null = null;

/** Read the layout once; labels fall back to US names until (or unless) it arrives */
export async function loadKeyLabels(): Promise<void> {
  const kb = (navigator as Navigator & { keyboard?: KeyboardApi }).keyboard;
  if (!kb?.getLayoutMap) return;
  try {
    layout = await kb.getLayoutMap();
  } catch {
    layout = null;
  }
}

/** What is printed on the key with this `code`: "A" for KeyQ on AZERTY */
export function keyLabel(code: string): string {
  const k = layout?.get(code);
  if (k) return k.toUpperCase();
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}

/** Tests: forget the layout */
export function resetKeyLabels(map: LayoutMap | null = null): void {
  layout = map;
}
