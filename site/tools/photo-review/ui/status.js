import { SAVE_STATUSES } from '../core/status.js';
import { formatDateTime, formatNumber } from './format.js';
import { getReadOnlyReasonText } from './messages.js';

export function createStatusUI({
  pillBtnEl,
  popoverEl,
  popoverLocationEl,
  popoverReadOnlyRowEl,
  popoverReadOnlyEl,
  popoverSavedAtEl,
  popoverExportedAtEl,
  popoverOrphansCountEl,
  popoverOrphansListEl,
  importBtnEl,
  importInputEl,
  exportBtnEl,
  bannerEl,
  bannerMessageEl,
  bannerActionsEl,
  bannerCloseBtnEl,
  dialogEl,
  dialogTitleEl,
  dialogMessageEl,
  dialogDetailsEl,
  dialogConfirmBtnEl,
  dialogCancelBtnEl,
  onExport,
  onImportFile,
  onDialogClosed,
}) {
  let popoverOpen = false;
  let pillEmphasized = false;
  let lastStatusInfo = null;
  let bannerTimerId = null;
  let dialogResolve = null;

  const cancelBannerTimer = () => {
    if (bannerTimerId !== null) {
      clearTimeout(bannerTimerId);
      bannerTimerId = null;
    }
  };

  const closePopover = ({ returnFocus = false } = {}) => {
    if (!popoverOpen) return;
    popoverOpen = false;
    popoverEl.hidden = true;
    pillBtnEl.setAttribute('aria-expanded', 'false');
    if (returnFocus) {
      pillBtnEl.focus({ preventScroll: true });
    }
  };

  const openPopover = () => {
    if (popoverOpen) return;
    popoverOpen = true;
    popoverEl.hidden = false;
    pillBtnEl.setAttribute('aria-expanded', 'true');
  };

  const togglePopover = () => {
    if (popoverOpen) {
      closePopover();
    } else {
      openPopover();
    }
  };

  pillBtnEl.addEventListener('click', (event) => {
    event.stopPropagation();
    togglePopover();
  });

  document.addEventListener('pointerdown', (event) => {
    if (!popoverOpen) return;
    const target = event.target;
    if (
      target instanceof Node &&
      (popoverEl.contains(target) || pillBtnEl.contains(target))
    ) {
      return;
    }
    closePopover();
  });

  exportBtnEl.addEventListener('click', () => {
    closePopover();
    onExport?.();
  });

  importBtnEl.addEventListener('click', () => {
    if (importBtnEl.disabled) return;
    importInputEl.value = '';
    importInputEl.click();
  });

  importInputEl.addEventListener('change', () => {
    const file = importInputEl.files?.[0] ?? null;
    importInputEl.value = '';
    if (!file) return;
    closePopover();
    onImportFile?.(file);
  });

  bannerCloseBtnEl.addEventListener('click', () => {
    hideBanner();
  });

  const finishDialog = (outcome) => {
    const resolve = dialogResolve;
    dialogResolve = null;
    if (dialogEl.open) {
      dialogEl.close();
    }
    if (resolve) {
      resolve(outcome);
    }
    onDialogClosed?.();
  };

  dialogConfirmBtnEl.addEventListener('click', () => {
    finishDialog('confirm');
  });

  dialogCancelBtnEl.addEventListener('click', () => {
    finishDialog('secondary');
  });

  dialogEl.addEventListener('cancel', (event) => {
    event.preventDefault();
    finishDialog('dismiss');
  });

  const applyPillClasses = (statusInfo) => {
    const isReadOnly = statusInfo.status === SAVE_STATUSES.READ_ONLY;
    const isWarning = !isReadOnly && (statusInfo.isWarning || pillEmphasized);

    pillBtnEl.classList.toggle('is-browser', !isReadOnly);
    pillBtnEl.classList.toggle('is-readonly', isReadOnly);
    pillBtnEl.classList.toggle('is-warning', isWarning);
  };

  const renderStatus = (statusInfo, details = {}) => {
    lastStatusInfo = statusInfo;
    if (
      statusInfo.status === SAVE_STATUSES.READ_ONLY ||
      statusInfo.unexportedCount === 0
    ) {
      pillEmphasized = false;
    }

    if (statusInfo.status === SAVE_STATUSES.READ_ONLY) {
      pillBtnEl.textContent = '⊘ 읽기 전용';
    } else if (statusInfo.unexportedCount > 0) {
      pillBtnEl.textContent = `◐ 이 브라우저에만 보관 중 · 내보내지 않은 변경 ${formatNumber(statusInfo.unexportedCount)}건`;
    } else {
      pillBtnEl.textContent = '◐ 이 브라우저에만 보관 중';
    }

    applyPillClasses(statusInfo);

    popoverLocationEl.textContent =
      '이 브라우저(IndexedDB). 폴더에는 쓰지 않습니다';

    if (statusInfo.readOnlyReason) {
      popoverReadOnlyEl.textContent = getReadOnlyReasonText(
        statusInfo.readOnlyReason,
      );
      popoverReadOnlyRowEl.hidden = false;
    } else {
      popoverReadOnlyEl.textContent = '';
      popoverReadOnlyRowEl.hidden = true;
    }

    popoverSavedAtEl.textContent = formatDateTime(
      details.lastSavedAt,
      '기록 없음',
    );
    popoverExportedAtEl.textContent = formatDateTime(
      details.lastExportedAt,
      '내보낸 기록 없음',
    );

    const orphanPaths = Array.isArray(details.orphanPaths)
      ? details.orphanPaths
      : [];
    popoverOrphansCountEl.textContent = `${formatNumber(orphanPaths.length)}건`;

    if (orphanPaths.length > 0) {
      const fragment = document.createDocumentFragment();
      for (const relPath of orphanPaths) {
        const li = document.createElement('li');
        li.textContent = relPath;
        fragment.append(li);
      }
      popoverOrphansListEl.replaceChildren(fragment);
      popoverOrphansListEl.hidden = false;
    } else {
      popoverOrphansListEl.replaceChildren();
      popoverOrphansListEl.hidden = true;
    }

    importBtnEl.disabled = statusInfo.status === SAVE_STATUSES.READ_ONLY;
  };

  const emphasizePill = () => {
    pillEmphasized = true;
    if (lastStatusInfo) {
      applyPillClasses(lastStatusInfo);
    }
  };

  const hideBanner = () => {
    cancelBannerTimer();
    bannerEl.hidden = true;
    bannerEl.classList.remove('is-warning');
    bannerMessageEl.textContent = '';
    bannerActionsEl.replaceChildren();
  };

  const showBanner = ({
    message,
    actions = [],
    autoDismissMs = 0,
    tone = 'info',
  }) => {
    cancelBannerTimer();
    bannerMessageEl.textContent = message;
    bannerEl.classList.toggle('is-warning', tone === 'warning');

    const fragment = document.createDocumentFragment();
    for (const action of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pr-banner-btn';
      button.textContent = action.label;
      if (action.disabled) {
        button.disabled = true;
      }
      button.addEventListener('click', () => {
        action.onClick?.();
        if (action.dismiss !== false) {
          hideBanner();
        }
      });
      fragment.append(button);
    }
    bannerActionsEl.replaceChildren(fragment);
    bannerEl.hidden = false;

    if (autoDismissMs > 0) {
      bannerTimerId = setTimeout(() => {
        bannerTimerId = null;
        hideBanner();
      }, autoDismissMs);
    }
  };

  const openDialog = ({
    title,
    message,
    details = '',
    confirmLabel,
    cancelLabel,
  }) => {
    closePopover();
    if (dialogResolve) {
      finishDialog('dismiss');
    }

    dialogTitleEl.textContent = title;
    dialogMessageEl.textContent = message;
    if (details) {
      dialogDetailsEl.textContent = details;
      dialogDetailsEl.hidden = false;
    } else {
      dialogDetailsEl.textContent = '';
      dialogDetailsEl.hidden = true;
    }
    dialogConfirmBtnEl.textContent = confirmLabel;
    dialogCancelBtnEl.textContent = cancelLabel;

    return new Promise((resolve) => {
      dialogResolve = resolve;
      dialogEl.showModal();
    });
  };

  const isDialogOpen = () => dialogEl.open;

  const isPopoverOpen = () => popoverOpen;

  const reset = () => {
    closePopover();
    hideBanner();
    pillEmphasized = false;
    lastStatusInfo = null;
  };

  return {
    renderStatus,
    emphasizePill,
    showBanner,
    hideBanner,
    openDialog,
    isDialogOpen,
    isPopoverOpen,
    closePopover,
    reset,
  };
}
