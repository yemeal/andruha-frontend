import { nextTick, onBeforeUnmount, watch, type Ref } from "vue";
import { useRouter } from "vue-router";

export const mobileLayout = window.matchMedia(
  "(max-width: 780px), (pointer: coarse) and (max-width: 1024px) and (max-height: 500px)",
);
const DIRECTION_THRESHOLD = 10;
const HORIZONTAL_RATIO = 1.6;
const MIN_DISTANCE = 60;
const MAX_DISTANCE = 112;
const EXCLUDED =
  "input, textarea, select, [contenteditable], [role=radiogroup], video, audio, .photo-viewer, .dialogue-card, .game-snack";

// Вертикальный скролл и масштабирование всегда остаются у браузера.
export function backSwipe(
  enabled: () => boolean,
  back: () => void,
  preview?: (distance: number) => void,
) {
  let start: Touch | undefined;
  let moved = false;
  function reset() {
    if (moved) preview?.(0);
    moved = false;
    start = undefined;
  }
  function touchstart(event: TouchEvent) {
    reset();
    if (
      !mobileLayout.matches ||
      !enabled() ||
      event.touches.length !== 1 ||
      (window.visualViewport?.scale ?? 1) !== 1 ||
      !(event.target instanceof Element) ||
      event.target.closest(EXCLUDED)
    )
      return;
    start = event.touches[0];
  }
  function touchmove(event: TouchEvent) {
    if (!start) return;
    const point = event.touches[0];
    if (event.touches.length !== 1 || point.identifier !== start.identifier)
      return reset();
    const dx = point.clientX - start.clientX;
    const dy = Math.abs(point.clientY - start.clientY);
    if (!moved && Math.max(Math.abs(dx), dy) < DIRECTION_THRESHOLD) return;
    if (dx <= dy * HORIZONTAL_RATIO || !enabled()) return reset();
    // У распознанного жеста гасим инерцию, иначе браузер съедает следующий тап.
    if (event.cancelable) event.preventDefault();
    moved = true;
    preview?.(dx);
  }
  function touchend(event: TouchEvent) {
    const point = event.changedTouches[0];
    if (
      !start ||
      !point ||
      event.touches.length ||
      point.identifier !== start.identifier ||
      (window.visualViewport?.scale ?? 1) !== 1
    )
      return reset();
    const dx = point.clientX - start.clientX;
    const dy = Math.abs(point.clientY - start.clientY);
    const threshold = Math.min(
      MAX_DISTANCE,
      Math.max(MIN_DISTANCE, window.innerWidth * 0.2),
    );
    reset();
    if (dx < threshold || dx <= dy * HORIZONTAL_RATIO || !enabled()) return;
    if (event.cancelable) event.preventDefault();
    back();
  }
  return {
    touchstartPassive: touchstart,
    touchmove,
    touchend,
    touchcancel: reset,
  };
}

// Один временный шаг на весь стек. В истории нет ID чатов и данных форм.
export function useMobileBack(hasLayer: Ref<boolean>, back: () => void) {
  const router = useRouter();
  const history = router.options.history;
  const path = router.currentRoute.value.fullPath;
  let returning = false;
  let stopped = false;
  function sync() {
    if (stopped || returning || history.location !== path) return;
    const armed =
      history.state.mobileLayer === true && history.state.back === path;
    if (hasLayer.value && !armed) history.push(path, { mobileLayer: true });
    else if (!hasLayer.value && armed) {
      returning = true;
      history.go(-1);
    }
  }
  const stop = history.listen((to, from, { delta }) => {
    if (to !== path || from !== path) return;
    if (!returning && delta < 0 && hasLayer.value) back();
    returning = false;
    if (delta < 0) void nextTick(sync);
  });
  watch(hasLayer, sync, { immediate: true, flush: "post" });
  onBeforeUnmount(() => {
    stopped = true;
    stop();
  });
}
