import { SAVE_STATUSES } from '../core/status.js';
import { formatDateTime, formatNumber } from './format.js';
import {
  getReadOnlyReasonText,
  getSaveLocationText,
  getSaveStatusPillText,
} from './messages.js';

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
  retryPermissionBtnEl,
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
  onRetryPermission,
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

  retryPermissionBtnEl?.addEventListener('click', () => {
    closePopover();
    onRetryPermission?.();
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
    const { status } = statusInfo;
    const isFolder = status === SAVE_STATUSES.SAVED_TO_FOLDER;
    const isSaving = status === SAVE_STATUSES.SAVING;
    const isBrowser = status === SAVE_STATUSES.SAVED_IN_BROWSER;
    const isPermission = status === SAVE_STATUSES.PERMISSION_NEEDED;
    const isError = status === SAVE_STATUSES.ERROR;
    const isReadOnly = status === SAVE_STATUSES.READ_ONLY;
    const isWarning =
      !isReadOnly &&
      !isError &&
      ((isBrowser && statusInfo.isWarning) || pillEmphasized);

    pillBtnEl.classList.toggle('is-folder', isFolder);
    pillBtnEl.classList.toggle('is-saving', isSaving);
    pillBtnEl.classList.toggle('is-browser', isBrowser);
    pillBtnEl.classList.toggle('is-permission', isPermission);
    pillBtnEl.classList.toggle('is-error', isError);
    pillBtnEl.classList.toggle('is-readonly', isReadOnly);
    pillBtnEl.classList.toggle('is-warning', isWarning);
  };

  const renderStatus = (statusInfo, details = {}) => {
    lastStatusInfo = statusInfo;
    if (!statusInfo.needsLeaveConfirmation) {
      pillEmphasized = false;
    }

    pillBtnEl.textContent = getSaveStatusPillText(statusInfo, details);
    applyPillClasses(statusInfo);

    if (retryPermissionBtnEl) {
      retryPermissionBtnEl.hidden =
        statusInfo.status !== SAVE_STATUSES.PERMISSION_NEEDED;
    }

    exportBtnEl.hidden =
      statusInfo.status === SAVE_STATUSES.SAVED_TO_FOLDER ||
      statusInfo.status === SAVE_STATUSES.SAVING;

    popoverLocationEl.textContent = getSaveLocationText(statusInfo, details);

    if (statusInfo.readOnlyReason) {
      popoverReadOnlyEl.textContent = getReadOnlyReasonText(
        statusInfo.readOnlyReason,
      );
      popoverReadOnlyRowEl.hidden = false;
    } else {
      popoverReadOnlyEl.textContent = '';
      popoverReadOnlyRowEl.hidden = true;
    }

    const displayedSavedAt = details.hasDirectoryHandle
      ? details.lastFolderSavedAt
      : details.lastSavedAt;
    popoverSavedAtEl.textContent = formatDateTime(
      displayedSavedAt,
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
    bannerEl.classList.remove('is-warning', 'is-error');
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
    bannerEl.classList.toggle('is-error', tone === 'error');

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
