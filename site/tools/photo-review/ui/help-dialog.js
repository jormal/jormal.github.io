export function createHelpDialog({
  dialogEl,
  openBtnEl,
  closeBtnEl,
  singleKeyCheckboxEl,
  focusActiveView,
  onSingleKeyDisabledChange,
}) {
  let restoreFocus = null;

  const restore = () => {
    const target = restoreFocus;
    restoreFocus = null;
    if (typeof target === 'function') {
      target();
    } else if (target instanceof HTMLElement && target.isConnected) {
      target.focus({ preventScroll: true });
    }
  };
  const open = (opener = null) => {
    if (dialogEl.open) return;
    restoreFocus = opener ?? document.activeElement;
    dialogEl.showModal();
    closeBtnEl.focus({ preventScroll: true });
  };
  const close = () => {
    if (dialogEl.open) dialogEl.close();
  };

  openBtnEl.addEventListener('click', () => open(openBtnEl));
  closeBtnEl.addEventListener('click', close);
  dialogEl.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  dialogEl.addEventListener('close', restore);
  singleKeyCheckboxEl.addEventListener('change', () =>
    onSingleKeyDisabledChange?.(singleKeyCheckboxEl.checked),
  );

  return {
    openFromShortcut: () => open(focusActiveView),
    close,
    isOpen: () => dialogEl.open,
    setSingleKeyDisabled: (disabled) => {
      singleKeyCheckboxEl.checked = Boolean(disabled);
    },
  };
}
