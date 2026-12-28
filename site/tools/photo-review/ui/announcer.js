export function createAnnouncer({ announcerEl }) {
  let rafId = null;

  const announce = (message) => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    announcerEl.textContent = '';
    rafId = requestAnimationFrame(() => {
      rafId = null;
      announcerEl.textContent = message;
    });
  };

  return { announce };
}
