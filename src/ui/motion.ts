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
