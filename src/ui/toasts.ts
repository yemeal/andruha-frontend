import { onBeforeUnmount, ref } from "vue";

export type ToastKind = "info" | "error";
export type Toast = { id: number; message: string; kind: ToastKind };

const TOAST_DURATION = 2500;
const MAX_TOASTS = 8;

export function useToasts() {
  const toasts = ref<Toast[]>([]);
  const timers = new Map<number, number>();
  let nextId = 0;

  function remove(id: number) {
    window.clearTimeout(timers.get(id));
    timers.delete(id);
    toasts.value = toasts.value.filter((toast) => toast.id !== id);
  }

  function pushToast(message: string, kind: ToastKind = "info") {
    const id = ++nextId;
    toasts.value.unshift({ id, message, kind });
    if (toasts.value.length > MAX_TOASTS)
      remove(toasts.value[toasts.value.length - 1].id);
    timers.set(
      id,
      window.setTimeout(() => remove(id), TOAST_DURATION),
    );
  }

  onBeforeUnmount(() => {
    for (const timer of timers.values()) window.clearTimeout(timer);
    timers.clear();
  });

  return { toasts, pushToast, removeToast: remove };
}
