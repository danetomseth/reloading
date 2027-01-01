// Hands a measured group back to the screen that asked for it. The session
// screen opens the plot or photo screen with ?for=session and listens here;
// on save those screens send the result and go back. In memory only: the
// session screen stays mounted underneath while the group is measured.
export type MeasuredGroup = { es: number; mr: number; distanceYd: number; n: number };

let listener: ((g: MeasuredGroup) => void) | null = null;

export function onGroupMeasured(fn: (g: MeasuredGroup) => void): () => void {
  listener = fn;
  return () => { if (listener === fn) listener = null; };
}

// true when a screen was listening
export function sendGroupMeasured(g: MeasuredGroup): boolean {
  if (!listener) return false;
  listener(g);
  return true;
}
