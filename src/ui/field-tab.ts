export function keepFieldCaret(event: KeyboardEvent) {
  if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey)
    return;
  const previous = document.activeElement;
  requestAnimationFrame(() => {
    const field = document.activeElement;
    if (
      field === previous ||
      !(
        field instanceof HTMLInputElement ||
        field instanceof HTMLTextAreaElement
      ) ||
      field.tabIndex !== 0
    )
      return;

    const end = field.selectionEnd;
    if (end !== null) {
      if (field.selectionStart !== end) field.setSelectionRange(end, end);
    } else {
      // Chromium exposes the automatically selected email through Selection.
      const selection = document.getSelection();
      if (selection && !selection.isCollapsed) selection.collapseToEnd();
    }
  });
}
