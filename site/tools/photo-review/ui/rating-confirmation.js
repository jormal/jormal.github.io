const CONFIRMATION_DURATION_MS = 2000;

export function createRatingConfirmation({
  confirmationEl,
  messageEl,
  undoBtnEl,
  onUndo,
}) {
  let timerId = null;
  let held = false;

  const clearTimer = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  };
  const hide = () => {
    clearTimer();
    held = false;
    confirmationEl.hidden = true;
  };
  const scheduleHide = () => {
    clearTimer();
    if (held || confirmationEl.hidden) return;
    timerId = setTimeout(() => {
      timerId = null;
      if (!held) confirmationEl.hidden = true;
    }, CONFIRMATION_DURATION_MS);
  };
  const show = (message) => {
    messageEl.textContent = message;
    confirmationEl.hidden = false;
    scheduleHide();
  };

  confirmationEl.addEventListener('pointerenter', () => {
    held = true;
    clearTimer();
  });
  confirmationEl.addEventListener('pointerleave', () => {
    held = false;
    scheduleHide();
  });
  confirmationEl.addEventListener('focusin', () => {
    held = true;
    clearTimer();
  });
  confirmationEl.addEventListener('focusout', () => {
    held = false;
    scheduleHide();
  });
  undoBtnEl.addEventListener('click', () => onUndo?.());

  return { show, hide };
}
