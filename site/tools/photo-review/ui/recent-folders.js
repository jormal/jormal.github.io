import { formatDateOnly, formatNumber } from './format.js';

export function createRecentFoldersUI({
  sectionEl,
  listEl,
  onReopenHandle,
  onPickAgain,
}) {
  const render = (items) => {
    const list = Array.isArray(items) ? items : [];
    if (list.length === 0) {
      listEl.replaceChildren();
      sectionEl.hidden = true;
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const item of list) {
      const card = document.createElement('li');
      card.className = 'pr-recent-card';

      const info = document.createElement('div');
      info.className = 'pr-recent-info';

      const nameEl = document.createElement('p');
      nameEl.className = 'pr-recent-name';
      nameEl.textContent = item.folderName;
      nameEl.title = item.folderName;

      const metaEl = document.createElement('p');
      metaEl.className = 'pr-recent-meta pr-tabular';
      const countsText = `별점 ${formatNumber(item.ratedCount)} / 사진 ${formatNumber(item.photoCount)}`;
      const dateText = formatDateOnly(item.lastOpenedAt, '');
      metaEl.textContent = dateText
        ? `${countsText} · ${dateText}`
        : countsText;

      info.append(nameEl, metaEl);

      const actions = document.createElement('div');
      actions.className = 'pr-recent-actions';

      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'pr-secondary-btn pr-recent-btn';
      if (item.canReopenByHandle) {
        actionBtn.textContent = '다시 열기';
        actionBtn.addEventListener('click', () => {
          onReopenHandle?.(item);
        });
      } else {
        actionBtn.textContent = '같은 폴더 다시 선택';
        actionBtn.addEventListener('click', () => {
          onPickAgain?.(item);
        });
      }

      actions.append(actionBtn);
      card.append(info, actions);
      fragment.append(card);
    }

    listEl.replaceChildren(fragment);
    sectionEl.hidden = false;
  };

  return { render };
}
