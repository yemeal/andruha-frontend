import { onScopeDispose, ref, shallowRef } from "vue";
import type { PublicProfile } from "../api";

export function useProfileLookup(
  find: (name: string, signal: AbortSignal) => Promise<PublicProfile>,
  authFailure: (cause: unknown) => boolean,
) {
  const found = shallowRef<PublicProfile>();
  const failure = shallowRef<unknown>();
  const busy = ref(false);
  let request: AbortController | undefined;

  function clear() {
    request?.abort();
    found.value = undefined;
    failure.value = undefined;
    busy.value = false;
  }

  async function search(name: string) {
    clear();
    if (!name) return;
    request = new AbortController();
    const { signal } = request;
    busy.value = true;
    try {
      const result = await find(name, signal);
      if (signal.aborted) return;
      found.value = result;
      return result;
    } catch (cause) {
      if (!signal.aborted && !authFailure(cause)) failure.value = cause;
    } finally {
      if (!signal.aborted) busy.value = false;
    }
  }

  onScopeDispose(clear);
  return { found, failure, busy, search, clear };
}
