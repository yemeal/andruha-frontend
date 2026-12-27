import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { KeyRound, UserMinus } from "@lucide/vue";
import type ActionMenu from "./ActionMenu.vue";
import type { ActionMenuItem } from "./ActionMenu.vue";

export type MemberAction = { type: "remove" | "transfer"; userId: string };

export function useMemberMenu(
  allowed: (action: MemberAction) => boolean,
  confirm: (action: MemberAction) => void,
) {
  const menu = ref<InstanceType<typeof ActionMenu>>();
  const target = ref<string>();
  let origin: HTMLElement | undefined;
  let hold:
    { pointer: number; x: number; y: number; timer: number } | undefined;
  let suppressClick = false;
  function cancelHold() {
    window.clearTimeout(hold?.timer);
    hold = undefined;
  }
  function dismiss(restore = false) {
    cancelHold();
    menu.value?.hide();
    target.value = undefined;
    if (restore) origin?.focus({ preventScroll: true });
  }
  function choose(action: MemberAction) {
    dismiss(true);
    if (allowed(action)) confirm(action);
  }
  // Нативный auto-popover закрывается синтетическим click после touchend.
  watch(target, (id, _, cleanup) => {
    if (!id) return;
    function outside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !menu.value?.element?.contains(event.target)
      )
        dismiss();
    }
    document.addEventListener("pointerdown", outside, true);
    cleanup(() => document.removeEventListener("pointerdown", outside, true));
  });
  const items = computed<ActionMenuItem[]>(() => {
    const userId = target.value;
    if (!userId) return [];
    const result: ActionMenuItem[] = [];
    const transfer: MemberAction = { type: "transfer", userId };
    const remove: MemberAction = { type: "remove", userId };
    if (allowed(transfer))
      result.push({
        id: "transfer",
        label: "передать владение",
        icon: KeyRound,
        select: () => choose(transfer),
      });
    if (allowed(remove))
      result.push({
        id: "remove",
        label: "исключить из группы",
        icon: UserMinus,
        danger: true,
        select: () => choose(remove),
      });
    return result;
  });
  watch(items, (value) => {
    if (!value.length && target.value) dismiss();
  });
  async function show(id: string, button: HTMLElement, x: number, y: number) {
    if (!allowed({ type: "remove", userId: id })) return;
    origin = button;
    target.value = id;
    await nextTick();
    const current = menu.value;
    const element = current?.element;
    if (!current || !element || !button.isConnected || target.value !== id)
      return;
    current.show();
    const view = window.visualViewport;
    const left = view?.offsetLeft ?? 0;
    const top = view?.offsetTop ?? 0;
    const right = left + (view?.width ?? window.innerWidth);
    const bottom = top + (view?.height ?? window.innerHeight);
    element.style.left =
      Math.max(left + 8, Math.min(x, right - element.offsetWidth - 8)) + "px";
    element.style.top =
      Math.max(
        top + 8,
        y + element.offsetHeight + 12 > bottom
          ? y - element.offsetHeight - 4
          : y + 4,
      ) + "px";
    current.focusFirst();
  }
  function context(event: MouseEvent, id: string) {
    if (hold || ("pointerType" in event && event.pointerType === "touch"))
      return;
    const button = event.currentTarget as HTMLElement;
    const rect = button.getBoundingClientRect();
    void show(
      id,
      button,
      event.clientX || rect.left + 12,
      event.clientY || rect.bottom,
    );
  }
  function key(event: KeyboardEvent, id: string) {
    if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey))
      return;
    event.preventDefault();
    const button = event.currentTarget as HTMLElement;
    const rect = button.getBoundingClientRect();
    void show(id, button, rect.left + 12, rect.bottom);
  }
  function down(event: PointerEvent, id: string) {
    cancelHold();
    suppressClick = false;
    if (
      !event.isPrimary ||
      event.pointerType !== "touch" ||
      !allowed({ type: "remove", userId: id })
    )
      return;
    const button = event.currentTarget as HTMLElement;
    const { clientX: x, clientY: y, pointerId: pointer } = event;
    const timer = window.setTimeout(() => {
      hold = undefined;
      if (!button.isConnected) return;
      suppressClick = true;
      void show(id, button, x, y);
    }, 450);
    hold = { timer, pointer, x, y };
  }
  function move(event: PointerEvent) {
    if (
      hold?.pointer === event.pointerId &&
      Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 10
    )
      cancelHold();
  }
  function consumed(event: MouseEvent) {
    cancelHold();
    const consumed = suppressClick && event.detail !== 0;
    suppressClick = false;
    return consumed;
  }
  onBeforeUnmount(cancelHold);
  return {
    menu,
    target,
    items,
    dismiss,
    context,
    key,
    down,
    move,
    cancelHold,
    consumed,
  };
}
