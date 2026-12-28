type ToastListener = (message: string) => void;

const listeners = new Set<ToastListener>();

export function showSuccessToast(message: string): void {
  listeners.forEach((listener) => listener(message));
}

export function subscribeToSuccessToast(listener: ToastListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
