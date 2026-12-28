export function bindInteractionFocusReturn({ rootEl, focusActiveView }) {
  let pointerControl = null;
  const returnFocus = () => requestAnimationFrame(() => focusActiveView());
  const handlePointerDown = (event) => {
    pointerControl =
      event.target instanceof Element
        ? event.target.closest('[data-return-focus]')
        : null;
  };
  const handleClick = (event) => {
    if (event.detail <= 0 || !(event.target instanceof Element)) return;
    const control = event.target.closest('[data-return-focus]');
    if (!control || !rootEl.contains(control)) return;
    returnFocus();
  };
  const handleChange = (event) => {
    if (
      pointerControl &&
      event.target === pointerControl &&
      rootEl.contains(pointerControl)
    ) {
      returnFocus();
    }
    pointerControl = null;
  };

  rootEl.addEventListener('pointerdown', handlePointerDown);
  rootEl.addEventListener('click', handleClick);
  rootEl.addEventListener('change', handleChange);
  return () => {
    rootEl.removeEventListener('pointerdown', handlePointerDown);
    rootEl.removeEventListener('click', handleClick);
    rootEl.removeEventListener('change', handleChange);
  };
}
