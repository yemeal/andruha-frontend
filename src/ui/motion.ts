/** Web Animations принимает миллисекунды, CSS-токен может содержать s или ms. */
export function motionMilliseconds(
  style: CSSStyleDeclaration,
  token: string,
): number {
  const time = style.getPropertyValue(token).trim();
  const amount = Number.parseFloat(time);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (time.endsWith("ms")) return amount;
  return time.endsWith("s") ? amount * 1000 : 0;
}

/** Переход между двумя естественными высотами, с мягким отскоком в конце. */
export function animateContentHeight(
  element: HTMLElement,
  previousHeight: number,
): Animation | undefined {
  if (
    !previousHeight ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return;

  const height = element.offsetHeight;
  const styles = getComputedStyle(element);
  const duration = motionMilliseconds(styles, "--chat-motion-control");
  if (height === previousHeight || !duration) return;

  const easing = styles.getPropertyValue("--chat-motion-ease").trim();
  const overshoot = Math.max(
    0,
    height + Math.sign(height - previousHeight) * 4,
  );
  return element.animate(
    [
      { height: `${previousHeight}px`, easing },
      { height: `${overshoot}px`, offset: 0.78, easing: "ease-in-out" },
      { height: `${height}px` },
    ],
    { duration },
  );
}
