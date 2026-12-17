/** Shift+Enter оставляем полю, а Enter во время композиции — методу ввода. */
export function submitOnEnter(event: KeyboardEvent) {
  if (
    event.shiftKey ||
    event.altKey ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.defaultPrevented
  )
    return;

  event.preventDefault();
  if (!event.repeat && event.currentTarget instanceof HTMLTextAreaElement)
    event.currentTarget.form?.requestSubmit();
}
