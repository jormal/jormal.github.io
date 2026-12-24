import {
  formatFilterChipAriaLabel,
  formatFilterChipLabel,
} from './messages.js';

export function renderFilterStatus({
  filterChipEl,
  gridEmptyClearBtnEl,
  filter,
  mode,
  matchedCount,
}) {
  const activeFilter = filter ? { ...filter, mode } : null;
  const hasFilter = Boolean(activeFilter);
  filterChipEl.hidden = !hasFilter;
  gridEmptyClearBtnEl.hidden = !hasFilter;
  if (!hasFilter) return;

  const label = formatFilterChipLabel(activeFilter, matchedCount);
  filterChipEl.textContent = label;
  filterChipEl.setAttribute('aria-label', formatFilterChipAriaLabel(label));
}
