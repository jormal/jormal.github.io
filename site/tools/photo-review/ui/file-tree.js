import { FILE_TREE_ROW_KINDS } from '../core/filter.js';
import {
  FILE_TREE_ROW_HEIGHT,
  getVerticalVisibleRange,
} from '../core/viewport.js';
import {
  formatByteSize,
  formatFolderCounts,
  getFileKindLabel,
} from './format.js';

const INDENT_PX_PER_DEPTH = 18;
const NAME_BASE_PADDING_LEFT_PX = 12;
const FALLBACK_VIEWPORT_HEIGHT_PX = 600;

export function createFileTree({
  scrollEl,
  spacerEl,
  rowsEl,
  emptyEl,
  onSelectRow,
  onOpenPhoto,
  onToggleFolder,
}) {
  let rows = [];
  let selectedPath = null;
  let indexByPath = new Map();
  let rafId = null;
  let renderedStart = -1;
  let renderedEnd = -1;

  const cancelScheduledRender = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const updateSelection = () => {
    let activeId = null;
    for (const rowEl of rowsEl.children) {
      const isSelected = rowEl.dataset.path === selectedPath;
      rowEl.classList.toggle('is-selected', isSelected);
      rowEl.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      if (isSelected) {
        activeId = rowEl.id;
      }
    }

    if (activeId) {
      scrollEl.setAttribute('aria-activedescendant', activeId);
    } else {
      scrollEl.removeAttribute('aria-activedescendant');
    }
  };

  const rebuildIndex = () => {
    indexByPath = new Map();
    for (let index = 0; index < rows.length; index += 1) {
      indexByPath.set(rows[index].path, index);
    }
  };

  const renderRowElement = (row, index) => {
    const isSelected = row.path === selectedPath;
    const isFolder = row.kind === FILE_TREE_ROW_KINDS.FOLDER;
    const isOther = row.kind === FILE_TREE_ROW_KINDS.OTHER;

    const itemEl = document.createElement('div');
    itemEl.id = `pr-tree-row-${index}`;
    itemEl.className = 'pr-tree-row';
    if (isFolder) itemEl.classList.add('is-folder');
    if (isOther) itemEl.classList.add('is-other');
    if (row.isSidecar) itemEl.classList.add('is-sidecar');
    if (isSelected) itemEl.classList.add('is-selected');

    itemEl.setAttribute('role', 'treeitem');
    itemEl.setAttribute('aria-level', String(row.depth + 1));
    itemEl.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    if (isFolder) {
      itemEl.setAttribute('aria-expanded', row.collapsed ? 'false' : 'true');
    }

    itemEl.dataset.index = String(index);
    itemEl.dataset.path = row.path;
    itemEl.dataset.kind = row.kind;
    itemEl.style.transform = `translateY(${index * FILE_TREE_ROW_HEIGHT}px)`;

    const nameCell = document.createElement('span');
    nameCell.className = 'pr-tree-cell-name';
    nameCell.style.paddingLeft = `${NAME_BASE_PADDING_LEFT_PX + row.depth * INDENT_PX_PER_DEPTH}px`;
    nameCell.title = row.path;

    const glyph = document.createElement('span');
    glyph.className = 'pr-tree-glyph';
    glyph.setAttribute('aria-hidden', 'true');
    if (isFolder) {
      glyph.textContent = row.collapsed ? '▸' : '▾';
    } else {
      glyph.textContent = '';
    }

    const nameText = document.createElement('span');
    nameText.className = 'pr-tree-name-text';
    nameText.textContent = row.name;

    nameCell.append(glyph, nameText);
    itemEl.append(nameCell);

    if (isFolder) {
      const countsCell = document.createElement('span');
      countsCell.className = 'pr-tree-cell-counts';
      countsCell.textContent = formatFolderCounts(
        row.photoCount,
        row.otherCount,
      );
      itemEl.append(countsCell);
    } else {
      const kindCell = document.createElement('span');
      kindCell.className = 'pr-tree-cell-kind';
      const kindBadge = document.createElement('span');
      kindBadge.className = row.isSidecar
        ? 'pr-kind-badge is-sidecar'
        : isOther
          ? 'pr-kind-badge is-other'
          : 'pr-kind-badge is-photo';
      kindBadge.textContent = getFileKindLabel(row);
      kindCell.append(kindBadge);

      const sizeCell = document.createElement('span');
      sizeCell.className = 'pr-tree-cell-size';
      sizeCell.textContent = formatByteSize(row.size);

      itemEl.append(kindCell, sizeCell);
    }

    return itemEl;
  };

  const render = ({ force = false } = {}) => {
    cancelScheduledRender();

    if (rows.length === 0) {
      spacerEl.style.height = '0px';
      if (force || renderedStart !== -1 || renderedEnd !== -1) {
        rowsEl.replaceChildren();
        renderedStart = -1;
        renderedEnd = -1;
      }
      scrollEl.removeAttribute('aria-activedescendant');
      if (emptyEl) emptyEl.hidden = false;
      return true;
    }

    if (emptyEl) emptyEl.hidden = true;

    const viewportHeight = scrollEl.clientHeight || FALLBACK_VIEWPORT_HEIGHT_PX;
    const range = getVerticalVisibleRange({
      totalCount: rows.length,
      scrollTop: scrollEl.scrollTop,
      viewportHeight,
      itemSize: FILE_TREE_ROW_HEIGHT,
      gap: 0,
    });

    if (
      !force &&
      range.renderStart === renderedStart &&
      range.renderEnd === renderedEnd
    ) {
      return false;
    }

    spacerEl.style.height = `${range.totalHeight}px`;

    const fragment = document.createDocumentFragment();
    let activeId = null;

    for (let index = range.renderStart; index < range.renderEnd; index += 1) {
      const row = rows[index];
      const rowEl = renderRowElement(row, index);
      if (row.path === selectedPath) {
        activeId = rowEl.id;
      }
      fragment.append(rowEl);
    }

    rowsEl.replaceChildren(fragment);
    renderedStart = range.renderStart;
    renderedEnd = range.renderEnd;

    if (activeId) {
      scrollEl.setAttribute('aria-activedescendant', activeId);
    } else {
      scrollEl.removeAttribute('aria-activedescendant');
    }

    return true;
  };

  const scheduleRender = () => {
    if (rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      render();
    });
  };

  const scrollIndexIntoView = (index) => {
    if (index < 0 || index >= rows.length) return;
    const rowTop = index * FILE_TREE_ROW_HEIGHT;
    const rowBottom = rowTop + FILE_TREE_ROW_HEIGHT;
    const viewTop = scrollEl.scrollTop;
    const viewHeight = scrollEl.clientHeight;
    if (viewHeight <= 0) return;

    if (rowTop < viewTop) {
      scrollEl.scrollTop = rowTop;
    } else if (rowBottom > viewTop + viewHeight) {
      scrollEl.scrollTop = rowBottom - viewHeight;
    }
  };

  const selectIndex = (index, { scroll = true } = {}) => {
    if (rows.length === 0) return;
    const clamped = Math.max(0, Math.min(rows.length - 1, index));
    const row = rows[clamped];
    selectedPath = row.path;
    if (scroll) {
      scrollIndexIntoView(clamped);
    }
    if (!render()) {
      updateSelection();
    }
    onSelectRow?.(row);
  };

  scrollEl.addEventListener('scroll', scheduleRender, { passive: true });

  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(() => {
      scheduleRender();
    });
    observer.observe(scrollEl);
  }

  const getRowFromEvent = (event) => {
    const rowEl = event.target.closest('[data-index]');
    if (!rowEl) return null;
    const index = Number(rowEl.dataset.index);
    return rows[index] ?? null;
  };

  rowsEl.addEventListener('click', (event) => {
    const row = getRowFromEvent(event);
    if (!row) return;

    selectedPath = row.path;
    updateSelection();
    onSelectRow?.(row);

    if (row.kind === FILE_TREE_ROW_KINDS.FOLDER) {
      onToggleFolder?.(row.path);
    }

    scrollEl.focus({ preventScroll: true });
  });

  rowsEl.addEventListener('dblclick', (event) => {
    const row = getRowFromEvent(event);
    if (!row) return;

    if (row.kind === FILE_TREE_ROW_KINDS.PHOTO) {
      onOpenPhoto?.(row.relPath);
    }
  });

  scrollEl.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (rows.length === 0) return;

    const currentIndex =
      selectedPath !== null && indexByPath.has(selectedPath)
        ? indexByPath.get(selectedPath)
        : 0;
    const currentRow = rows[currentIndex];

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      selectIndex(currentIndex + 1);
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      selectIndex(currentIndex - 1);
      return;
    }

    if (event.key === 'Home') {
      event.preventDefault();
      event.stopPropagation();
      selectIndex(0);
      return;
    }

    if (event.key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      selectIndex(rows.length - 1);
      return;
    }

    if (event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      if (currentRow.kind === FILE_TREE_ROW_KINDS.FOLDER) {
        if (currentRow.collapsed) {
          onToggleFolder?.(currentRow.path);
        } else if (
          currentIndex + 1 < rows.length &&
          rows[currentIndex + 1].depth > currentRow.depth
        ) {
          selectIndex(currentIndex + 1);
        }
      }
      return;
    }

    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      if (
        currentRow.kind === FILE_TREE_ROW_KINDS.FOLDER &&
        !currentRow.collapsed
      ) {
        onToggleFolder?.(currentRow.path);
      } else if (currentRow.depth > 0) {
        const targetDepth = currentRow.depth - 1;
        for (let idx = currentIndex - 1; idx >= 0; idx -= 1) {
          if (
            rows[idx].kind === FILE_TREE_ROW_KINDS.FOLDER &&
            rows[idx].depth === targetDepth
          ) {
            selectIndex(idx);
            break;
          }
        }
      }
      return;
    }

    if (event.code === 'Space' && !event.shiftKey) {
      if (currentRow.kind === FILE_TREE_ROW_KINDS.FOLDER) {
        event.preventDefault();
        event.stopPropagation();
        onToggleFolder?.(currentRow.path);
      }
      return;
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      if (currentRow.kind === FILE_TREE_ROW_KINDS.FOLDER) {
        event.preventDefault();
        event.stopPropagation();
        onToggleFolder?.(currentRow.path);
      } else if (currentRow.kind === FILE_TREE_ROW_KINDS.PHOTO) {
        event.preventDefault();
        event.stopPropagation();
        onOpenPhoto?.(currentRow.relPath);
      }
    }
  });

  const setRows = (nextRows, nextSelectedPath = selectedPath) => {
    rows = Array.isArray(nextRows) ? nextRows : [];
    rebuildIndex();

    if (nextSelectedPath !== null && indexByPath.has(nextSelectedPath)) {
      selectedPath = nextSelectedPath;
    } else if (rows.length > 0 && !indexByPath.has(selectedPath)) {
      selectedPath = rows[0].path;
    } else if (rows.length === 0) {
      selectedPath = null;
    }

    render({ force: true });
  };

  const setSelectedPath = (path, { scrollIntoView = false } = {}) => {
    if (path !== null && indexByPath.has(path)) {
      selectedPath = path;
      if (scrollIntoView) {
        scrollIndexIntoView(indexByPath.get(path));
      }
      if (!render()) {
        updateSelection();
      }
    }
  };

  const getSelectedRow = () => {
    if (selectedPath === null || !indexByPath.has(selectedPath)) return null;
    return rows[indexByPath.get(selectedPath)] ?? null;
  };

  const refresh = () => {
    render();
  };

  const focus = () => {
    scrollEl.focus({ preventScroll: true });
  };

  const reset = () => {
    rows = [];
    selectedPath = null;
    indexByPath.clear();
    scrollEl.scrollTop = 0;
    render({ force: true });
  };

  return {
    setRows,
    setSelectedPath,
    getSelectedRow,
    refresh,
    focus,
    reset,
  };
}
