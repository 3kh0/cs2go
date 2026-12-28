let pending: (() => void) | undefined;

export function beginInspect(cancel: () => void) {
  if (pending !== cancel) cancelInspect();
  pending = cancel;
}

export function endInspect(cancel: () => void) {
  if (pending === cancel) pending = undefined;
}

export function cancelInspect() {
  const cancel = pending;
  pending = undefined;
  cancel?.();
  return !!cancel;
}

export function focusIdle(from: HTMLElement) {
  const { activeElement, body } = document;
  return !activeElement || activeElement === body || from.contains(activeElement);
}
