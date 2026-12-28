import { FILTER_MODES, SORT_FIELDS } from '../core/filter.js';
import { formatNumber } from './format.js';

const RATING_ROWS = [5, 4, 3, 2, 1, 0];

export function createRatingSummary({
  sectionEl,
  modeExactBtnEl,
  modeAtLeastBtnEl,
  sortSelectEl,
  rowButtons,
  rowBars,
  rowCounts,
  onToggleRating,
  onSetMode,
  onSetSort,
}) {
  modeExactBtnEl.dataset.returnFocus = '';
  modeAtLeastBtnEl.dataset.returnFocus = '';
  sortSelectEl.dataset.returnFocus = '';
  for (const button of rowButtons) {
    button.dataset.returnFocus = '';
    button.addEventListener('click', () => {
      onToggleRating?.(Number(button.dataset.filterRating));
    });
  }
  modeExactBtnEl.addEventListener('click', () =>
    onSetMode?.(FILTER_MODES.EXACT),
  );
  modeAtLeastBtnEl.addEventListener('click', () =>
    onSetMode?.(FILTER_MODES.AT_LEAST),
  );
  sortSelectEl.addEventListener('change', () =>
    onSetSort?.(sortSelectEl.value),
  );

  const render = ({ counts, filter, mode, sort, disabled = false }) => {
    const total = counts?.total ?? 0;
    sectionEl.classList.toggle('is-disabled', disabled || total === 0);
    const selectedRating = filter?.rating ?? null;
    const selectedMode = mode ?? FILTER_MODES.EXACT;
    modeExactBtnEl.setAttribute(
      'aria-pressed',
      selectedMode === FILTER_MODES.EXACT ? 'true' : 'false',
    );
    modeAtLeastBtnEl.setAttribute(
      'aria-pressed',
      selectedMode === FILTER_MODES.AT_LEAST ? 'true' : 'false',
    );
    modeExactBtnEl.disabled = disabled || total === 0;
    modeAtLeastBtnEl.disabled = disabled || total === 0;
    sortSelectEl.disabled = disabled || total === 0;
    sortSelectEl.value = sort?.field ?? SORT_FIELDS.PATH;

    for (const rating of RATING_ROWS) {
      const index = RATING_ROWS.indexOf(rating);
      const button = rowButtons[index];
      const bar = rowBars[index];
      const count =
        rating === 0
          ? (counts?.unrated ?? 0)
          : (counts?.byRating?.[rating] ?? 0);
      const isSelected = selectedRating === rating;
      const included =
        isSelected ||
        (selectedMode === FILTER_MODES.AT_LEAST &&
          selectedRating !== null &&
          rating > selectedRating);
      button.disabled = disabled || total === 0;
      button.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      button.classList.toggle('is-included', included);
      bar.style.width = `${total > 0 ? (count / total) * 100 : 0}%`;
      rowCounts[index].textContent = formatNumber(count);
    }
  };

  return { render };
}
