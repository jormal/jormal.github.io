import {
  FILE_TREE_ROW_KINDS,
  SORT_FIELDS,
  SORT_ORDERS,
  buildFileTree,
  flattenFileTree,
  sortPhotos,
} from './core/filter.js';
import { VIEWS } from './core/keymap.js';
import { SIDECAR_FILENAME } from './core/schema.js';
import { detectMissingCapabilities } from './io/capabilities.js';
import {
  canReopenDirectoryHandle,
  extractDropSource,
  isAbortError,
  pickDirectoryHandle,
  readDirectoryFileList,
  requestReopenDirectoryPermission,
  scanDirectoryHandle,
  scanDropSource,
  supportsDirectoryPicker,
  supportsFileInputCancelEvent,
} from './io/directory.js';
import { getRecentFolders } from './io/store.js';
import { createSessionController } from './session-controller.js';
import { createFileTree } from './ui/file-tree.js';
import { formatNumber } from './ui/format.js';
import {
  EXPORT_DONE_BANNER_MESSAGE,
  RECENT_FOLDER_READ_DENIED_MESSAGE,
  SIDECAR_CREATED_BANNER_MESSAGE,
  STORAGE_ERROR_BANNER_MESSAGE,
  UNEXPORTED_THRESHOLD_BANNER_MESSAGE,
  buildBackupFailedLandingMessage,
  buildImportBannerMessage,
  buildResumeBannerMessage,
  getFolderOpenErrorMessage,
  getReadOnlyBannerMessage,
  getUnreadableSidecarDialogOptions,
  getWriteErrorBannerMessage,
} from './ui/messages.js';
import { bindPanelResizer, createInfoPanel } from './ui/panel.js';
import { createRecentFoldersUI } from './ui/recent-folders.js';
import { bindShortcuts } from './ui/shortcuts.js';
import { createStatusUI } from './ui/status.js';
import { createViewer } from './ui/viewer.js';

const RESUME_BANNER_DURATION_MS = 8000;

function getFolderPath(relPath) {
  if (!relPath) return '';
  const slashIndex = relPath.lastIndexOf('/');
  return slashIndex >= 0 ? relPath.slice(0, slashIndex) : '';
}

function getAncestorFolderPaths(relPath) {
  const folder = getFolderPath(relPath);
  if (!folder) return [];
  const parts = folder.split('/');
  const ancestors = [];
  let current = '';
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    ancestors.push(current);
  }
  return ancestors;
}

function init() {
  const el = {
    body: document.body,
    landingHeader: document.getElementById('landing-header'),
    workspaceTopbar: document.getElementById('workspace-topbar'),
    topbarFolderName: document.getElementById('topbar-folder-name'),
    saveStatusPill: document.getElementById('save-status-pill'),
    saveStatusPopover: document.getElementById('save-status-popover'),
    popoverLocation: document.getElementById('popover-location'),
    popoverReadOnlyRow: document.getElementById('popover-readonly-row'),
    popoverReadOnly: document.getElementById('popover-readonly'),
    popoverSavedAt: document.getElementById('popover-saved-at'),
    popoverExportedAt: document.getElementById('popover-exported-at'),
    popoverOrphansCount: document.getElementById('popover-orphans-count'),
    popoverOrphansList: document.getElementById('popover-orphans-list'),
    importRecordBtn: document.getElementById('import-record-btn'),
    importRecordInput: document.getElementById('import-record-input'),
    retryPermissionBtn: document.getElementById('retry-permission-btn'),
    exportRecordBtn: document.getElementById('export-record-btn'),
    changeFolderBtn: document.getElementById('change-folder-btn'),
    statusBanner: document.getElementById('status-banner'),
    statusBannerMessage: document.getElementById('status-banner-message'),
    statusBannerActions: document.getElementById('status-banner-actions'),
    statusBannerClose: document.getElementById('status-banner-close'),
    confirmDialog: document.getElementById('confirm-dialog'),
    confirmDialogTitle: document.getElementById('confirm-dialog-title'),
    confirmDialogMessage: document.getElementById('confirm-dialog-message'),
    confirmDialogDetails: document.getElementById('confirm-dialog-details'),
    confirmDialogConfirm: document.getElementById('confirm-dialog-confirm'),
    confirmDialogCancel: document.getElementById('confirm-dialog-cancel'),
    landingScreen: document.getElementById('landing-screen'),
    unsupportedNotice: document.getElementById('unsupported-notice'),
    unsupportedList: document.getElementById('unsupported-list'),
    landingActions: document.getElementById('landing-actions'),
    openFolderBtn: document.getElementById('open-folder-btn'),
    folderInput: document.getElementById('folder-input'),
    dropZone: document.getElementById('drop-zone'),
    noticePicker: document.getElementById('notice-picker'),
    noticeWebkitdirectory: document.getElementById('notice-webkitdirectory'),
    landingError: document.getElementById('landing-error'),
    recentFoldersSection: document.getElementById('recent-folders-section'),
    recentFoldersList: document.getElementById('recent-folders-list'),
    loadingScreen: document.getElementById('loading-screen'),
    loadingCounted: document.getElementById('loading-counted'),
    loadingCounts: document.getElementById('loading-counts'),
    loadingCancelBtn: document.getElementById('loading-cancel-btn'),
    loadingIndeterminate: document.getElementById('loading-indeterminate'),
    workspaceScreen: document.getElementById('workspace-screen'),
    viewSingleBtn: document.getElementById('view-single-btn'),
    viewFilesBtn: document.getElementById('view-files-btn'),
    contextFolderPath: document.getElementById('context-folder-path'),
    singleView: document.getElementById('single-view'),
    stageImg: document.getElementById('stage-img'),
    stageErrorCard: document.getElementById('stage-error-card'),
    stageErrorKind: document.getElementById('stage-error-kind'),
    stageErrorName: document.getElementById('stage-error-name'),
    stageErrorReason: document.getElementById('stage-error-reason'),
    stageEmptyCard: document.getElementById('stage-empty-card'),
    stageEmptyMessage: document.getElementById('stage-empty-message'),
    emptyOpenBtn: document.getElementById('empty-open-btn'),
    stageCaption: document.getElementById('stage-caption'),
    stageCaptionName: document.getElementById('stage-caption-name'),
    stageCaptionCounter: document.getElementById('stage-caption-counter'),
    stagePrevBtn: document.getElementById('stage-prev-btn'),
    stageNextBtn: document.getElementById('stage-next-btn'),
    fileTreeView: document.getElementById('file-tree-view'),
    fileTreeScroll: document.getElementById('file-tree-scroll'),
    fileTreeSpacer: document.getElementById('file-tree-spacer'),
    fileTreeRows: document.getElementById('file-tree-rows'),
    fileTreeEmpty: document.getElementById('file-tree-empty'),
    panelResizer: document.getElementById('panel-resizer'),
    panelRatingSection: document.getElementById('panel-rating-section'),
    panelRatingGroup: document.getElementById('panel-rating-group'),
    panelStarButtons: Array.from(
      document.querySelectorAll('#panel-rating-group [data-rating]'),
    ),
    panelRatingValue: document.getElementById('panel-rating-value'),
    panelRatingClear: document.getElementById('panel-rating-clear'),
    panelNoteSection: document.getElementById('panel-note-section'),
    panelNoteInput: document.getElementById('panel-note-input'),
    panelEmpty: document.getElementById('panel-empty'),
    panelDetails: document.getElementById('panel-details'),
    panelNonPhotoNotice: document.getElementById('panel-non-photo-notice'),
    panelName: document.getElementById('panel-name'),
    panelSizeRow: document.getElementById('panel-size-row'),
    panelSize: document.getElementById('panel-size'),
    panelPath: document.getElementById('panel-path'),
    panelResolutionRow: document.getElementById('panel-resolution-row'),
    panelResolution: document.getElementById('panel-resolution'),
    panelModifiedRow: document.getElementById('panel-modified-row'),
    panelModified: document.getElementById('panel-modified'),
    panelFolderSummaryRow: document.getElementById('panel-folder-summary-row'),
    panelFolderSummary: document.getElementById('panel-folder-summary'),
  };

  const missingCapabilities = detectMissingCapabilities();
  if (missingCapabilities.length > 0) {
    const fragment = document.createDocumentFragment();
    for (const label of missingCapabilities) {
      const li = document.createElement('li');
      li.textContent = label;
      fragment.append(li);
    }
    el.unsupportedList.replaceChildren(fragment);
    el.unsupportedNotice.hidden = false;
    el.landingActions.hidden = true;
    return;
  }

  const useDirectoryPicker = supportsDirectoryPicker();
  el.noticePicker.hidden = !useDirectoryPicker;
  el.noticeWebkitdirectory.hidden = useDirectoryPicker;

  const state = {
    screen: 'landing',
    view: VIEWS.SINGLE,
    rootName: '',
    entries: [],
    photos: [],
    photoIndexByPath: new Map(),
    fileTree: null,
    treeRows: [],
    collapsedFolders: new Set(),
    currentPhotoIndex: -1,
    selectedTreeRow: null,
    decodedResolutions: new Map(),
    scanAbortController: null,
    openToken: 0,
  };

  const statusUI = createStatusUI({
    pillBtnEl: el.saveStatusPill,
    popoverEl: el.saveStatusPopover,
    popoverLocationEl: el.popoverLocation,
    popoverReadOnlyRowEl: el.popoverReadOnlyRow,
    popoverReadOnlyEl: el.popoverReadOnly,
    popoverSavedAtEl: el.popoverSavedAt,
    popoverExportedAtEl: el.popoverExportedAt,
    popoverOrphansCountEl: el.popoverOrphansCount,
    popoverOrphansListEl: el.popoverOrphansList,
    importBtnEl: el.importRecordBtn,
    importInputEl: el.importRecordInput,
    retryPermissionBtnEl: el.retryPermissionBtn,
    exportBtnEl: el.exportRecordBtn,
    bannerEl: el.statusBanner,
    bannerMessageEl: el.statusBannerMessage,
    bannerActionsEl: el.statusBannerActions,
    bannerCloseBtnEl: el.statusBannerClose,
    dialogEl: el.confirmDialog,
    dialogTitleEl: el.confirmDialogTitle,
    dialogMessageEl: el.confirmDialogMessage,
    dialogDetailsEl: el.confirmDialogDetails,
    dialogConfirmBtnEl: el.confirmDialogConfirm,
    dialogCancelBtnEl: el.confirmDialogCancel,
    onRetryPermission: () => {
      void handleRetryPermission();
    },
    onExport: () => handleExport(),
    onImportFile: (file) => void handleImportFile(file),
    onDialogClosed: () => {
      if (state.screen === 'workspace') {
        focusActiveView();
      }
    },
  });

  const recentFoldersUI = createRecentFoldersUI({
    sectionEl: el.recentFoldersSection,
    listEl: el.recentFoldersList,
    onReopenHandle: (item) => {
      void reopenRecentFolder(item);
    },
    onPickAgain: () => {
      void triggerOpenFolderPicker();
    },
  });

  function showStorageErrorBanner() {
    statusUI.showBanner({
      message: STORAGE_ERROR_BANNER_MESSAGE,
      tone: 'warning',
    });
  }

  function showUnexportedThresholdBanner() {
    statusUI.showBanner({
      message: UNEXPORTED_THRESHOLD_BANNER_MESSAGE,
      tone: 'warning',
      actions: [
        {
          label: '내보내기',
          onClick: () => handleExport(),
        },
      ],
    });
  }

  function showWriteErrorBanner(writeError) {
    statusUI.showBanner({
      message: getWriteErrorBannerMessage(writeError),
      tone: 'error',
      actions: [
        {
          label: '다시 시도',
          onClick: () => session.retryFolderWrite(),
        },
        {
          label: '내보내기',
          onClick: () => handleExport(),
        },
      ],
    });
  }

  function upsertSidecarEntry({ size, lastModified, getFile }) {
    if (state.screen !== 'workspace') return;

    const existing = state.entries.find(
      (entry) => entry && entry.relPath === SIDECAR_FILENAME,
    );
    if (existing) {
      existing.size = size;
      existing.lastModified = lastModified;
      existing.getFile = getFile;
    } else {
      state.entries.push({
        relPath: SIDECAR_FILENAME,
        name: SIDECAR_FILENAME,
        size,
        lastModified,
        getFile,
      });
    }

    const previousSelectedPath =
      state.selectedTreeRow?.path ?? fileTree.getSelectedRow()?.path ?? null;
    state.fileTree = buildFileTree(state.entries);
    state.treeRows = flattenFileTree(state.fileTree, state.collapsedFolders);
    fileTree.setRows(state.treeRows, previousSelectedPath);
    state.selectedTreeRow = fileTree.getSelectedRow();

    if (
      state.view === VIEWS.FILES &&
      state.selectedTreeRow?.relPath === SIDECAR_FILENAME
    ) {
      panel.showNonPhoto(state.selectedTreeRow.entry);
    }
  }

  const session = createSessionController({
    onStorageError: () => {
      if (state.screen === 'workspace') {
        showStorageErrorBanner();
      }
    },
    onStatusChange: (statusSnapshot) => {
      if (state.screen === 'workspace') {
        renderStatusSnapshot(statusSnapshot);
      }
    },
    onWriteError: ({ code, detail, statusSnapshot }) => {
      if (state.screen !== 'workspace') return;
      renderStatusSnapshot(statusSnapshot);
      showWriteErrorBanner({ code, detail });
    },
    onSidecarCreated: ({ statusSnapshot }) => {
      if (state.screen !== 'workspace') return;
      renderStatusSnapshot(statusSnapshot);
      statusUI.showBanner({
        message: SIDECAR_CREATED_BANNER_MESSAGE,
      });
    },
    onSidecarFileSynced: (fileInfo) => {
      upsertSidecarEntry(fileInfo);
    },
    onRecordUpdated: () => {
      if (state.screen !== 'workspace') return;
      const activePhoto = getActivePhoto();
      if (activePhoto) {
        panel.updatePhotoReview(
          activePhoto.relPath,
          session.getPhotoReview(activePhoto.relPath),
          { readOnly: session.isReadOnly() },
        );
      }
      renderStatusSnapshot(session.getStatusSnapshot());
    },
  });

  const panel = createInfoPanel({
    ratingSectionEl: el.panelRatingSection,
    ratingGroupEl: el.panelRatingGroup,
    starButtons: el.panelStarButtons,
    ratingValueEl: el.panelRatingValue,
    ratingClearBtnEl: el.panelRatingClear,
    noteSectionEl: el.panelNoteSection,
    noteInputEl: el.panelNoteInput,
    emptyEl: el.panelEmpty,
    detailsEl: el.panelDetails,
    nonPhotoNoticeEl: el.panelNonPhotoNotice,
    nameEl: el.panelName,
    sizeRowEl: el.panelSizeRow,
    sizeEl: el.panelSize,
    pathEl: el.panelPath,
    resolutionRowEl: el.panelResolutionRow,
    resolutionEl: el.panelResolution,
    modifiedRowEl: el.panelModifiedRow,
    modifiedEl: el.panelModified,
    folderSummaryRowEl: el.panelFolderSummaryRow,
    folderSummaryEl: el.panelFolderSummary,
    onRate: (rating) => handleRate(rating),
    onNoteCommit: (relPath, note) => handleNoteCommit(relPath, note),
    onReturnFocusToStage: () => focusActiveView(),
  });

  bindPanelResizer({
    separatorEl: el.panelResizer,
    containerEl: el.workspaceScreen,
  });

  const viewer = createViewer({
    stageEl: el.singleView,
    imgEl: el.stageImg,
    errorCardEl: el.stageErrorCard,
    errorKindEl: el.stageErrorKind,
    errorNameEl: el.stageErrorName,
    errorReasonEl: el.stageErrorReason,
    emptyCardEl: el.stageEmptyCard,
    emptyMessageEl: el.stageEmptyMessage,
    emptyOpenBtnEl: el.emptyOpenBtn,
    captionEl: el.stageCaption,
    captionNameEl: el.stageCaptionName,
    captionCounterEl: el.stageCaptionCounter,
    prevBtnEl: el.stagePrevBtn,
    nextBtnEl: el.stageNextBtn,
    onPrev: () => goToPhotoIndex(state.currentPhotoIndex - 1),
    onNext: () => goToPhotoIndex(state.currentPhotoIndex + 1),
    onOpenOtherFolder: () => returnToLanding(),
    onPhotoLoaded: ({ relPath, ok, width, height }) => {
      if (ok && width > 0 && height > 0) {
        state.decodedResolutions.set(relPath, { width, height });
      } else {
        state.decodedResolutions.delete(relPath);
      }

      const activePhoto = getActivePhoto();
      if (
        state.screen === 'workspace' &&
        activePhoto &&
        activePhoto.relPath === relPath
      ) {
        showPhotoContext(activePhoto);
      }
    },
  });

  const fileTree = createFileTree({
    scrollEl: el.fileTreeScroll,
    spacerEl: el.fileTreeSpacer,
    rowsEl: el.fileTreeRows,
    emptyEl: el.fileTreeEmpty,
    onSelectRow: (row) => handleSelectTreeRow(row),
    onOpenPhoto: (relPath) => openPhotoInSingleView(relPath),
    onToggleFolder: (folderPath) => toggleFolder(folderPath),
  });

  function focusActiveView() {
    if (state.view === VIEWS.SINGLE) {
      viewer.focusStage();
    } else {
      fileTree.focus();
    }
  }

  function getActivePhoto() {
    if (state.view === VIEWS.SINGLE) {
      return state.photos[state.currentPhotoIndex] ?? null;
    }
    if (state.selectedTreeRow?.kind === FILE_TREE_ROW_KINDS.PHOTO) {
      return state.selectedTreeRow.entry;
    }
    return null;
  }

  function canEditActivePhoto() {
    return (
      state.screen === 'workspace' &&
      !session.isReadOnly() &&
      getActivePhoto() !== null
    );
  }

  function renderStatusSnapshot(snapshot) {
    statusUI.renderStatus(snapshot.statusInfo, snapshot.details);
  }

  function applyEditStatus(result) {
    renderStatusSnapshot(result.statusSnapshot);
    if (result.crossedWarningThreshold) {
      showUnexportedThresholdBanner();
    }
  }

  function showOpenResultBanner(openResult) {
    if (openResult.readOnlyReason) {
      statusUI.showBanner({
        message: getReadOnlyBannerMessage(openResult.readOnlyReason),
      });
      return;
    }

    if (openResult.storageError) {
      showStorageErrorBanner();
      return;
    }

    if (openResult.loadedRatedCount > 0) {
      statusUI.showBanner({
        message: buildResumeBannerMessage({
          loadedRatedCount: openResult.loadedRatedCount,
          resumedFromLastPath: openResult.resumedFromLastPath,
          mergeSummary: openResult.mergeSummary,
          reconnectedCount: openResult.reconnectedCount,
          orphanCount: openResult.orphanCount,
        }),
        autoDismissMs: RESUME_BANNER_DURATION_MS,
        actions: [
          {
            label: '미평가 첫 사진',
            disabled: openResult.firstUnratedIndex < 0,
            onClick: () => {
              const idx = session.getFirstUnratedIndex(state.photos);
              if (idx >= 0) {
                goToPhotoIndex(idx);
              }
            },
          },
          {
            label: '처음부터',
            disabled: state.photos.length === 0,
            onClick: () => {
              goToPhotoIndex(0);
            },
          },
        ],
      });
      return;
    }

    if (openResult.reconnectedCount > 0 || openResult.orphanCount > 0) {
      statusUI.showBanner({
        message: buildResumeBannerMessage({
          loadedRatedCount: 0,
          resumedFromLastPath: false,
          mergeSummary: openResult.mergeSummary,
          reconnectedCount: openResult.reconnectedCount,
          orphanCount: openResult.orphanCount,
        }),
        autoDismissMs: RESUME_BANNER_DURATION_MS,
      });
      return;
    }

    if (openResult.crossedWarningOnOpen) {
      showUnexportedThresholdBanner();
    }
  }

  function showLandingError(message) {
    if (!message) {
      el.landingError.hidden = true;
      el.landingError.textContent = '';
      return;
    }
    el.landingError.textContent = message;
    el.landingError.hidden = false;
  }

  function setScreen(nextScreen) {
    state.screen = nextScreen;
    const isWorkspace = nextScreen === 'workspace';
    el.body.classList.toggle('is-workspace', isWorkspace);
    el.landingHeader.hidden = isWorkspace;
    el.workspaceTopbar.hidden = !isWorkspace;
    el.landingScreen.hidden = nextScreen !== 'landing';
    el.loadingScreen.hidden = nextScreen !== 'loading';
    el.workspaceScreen.hidden = !isWorkspace;
    if (!isWorkspace) {
      statusUI.hideBanner();
      statusUI.closePopover();
    }
  }

  function showCountedLoading() {
    el.loadingCounts.textContent = '파일 0개 · 사진 0장';
    el.loadingCounted.hidden = false;
    el.loadingIndeterminate.hidden = true;
    setScreen('loading');
  }

  function showIndeterminateLoading() {
    el.loadingCounted.hidden = true;
    el.loadingIndeterminate.hidden = false;
    setScreen('loading');
  }

  function updateLoadingCounts({ totalFiles, photoCount }) {
    el.loadingCounts.textContent = `파일 ${formatNumber(totalFiles)}개 · 사진 ${formatNumber(photoCount)}장`;
  }

  function updateContextFolderPath(folderPath) {
    const label = folderPath ? folderPath : `${state.rootName} (최상위)`;
    el.contextFolderPath.textContent = label;
    el.contextFolderPath.title = folderPath || state.rootName;
  }

  function showPhotoContext(photo) {
    updateContextFolderPath(getFolderPath(photo.relPath));
    panel.showPhoto(
      photo,
      state.decodedResolutions.get(photo.relPath) ?? null,
      session.getPhotoReview(photo.relPath),
      { readOnly: session.isReadOnly() },
    );
  }

  function updateViewButtons() {
    const isSingle = state.view === VIEWS.SINGLE;
    el.viewSingleBtn.classList.toggle('is-active', isSingle);
    el.viewSingleBtn.setAttribute('aria-pressed', isSingle ? 'true' : 'false');
    el.viewFilesBtn.classList.toggle('is-active', !isSingle);
    el.viewFilesBtn.setAttribute('aria-pressed', isSingle ? 'false' : 'true');
  }

  function showCurrentPhoto() {
    if (state.photos.length === 0) {
      const message =
        state.entries.length === 0
          ? '이 폴더에는 파일이 없습니다.'
          : '이 폴더에는 지원하는 사진 파일이 없습니다.';
      viewer.showEmpty(message);
      updateContextFolderPath('');
      panel.showEmpty(message);
      return;
    }

    const photo = state.photos[state.currentPhotoIndex];
    if (!photo) return;

    showPhotoContext(photo);
    viewer.showPhoto(photo, state.currentPhotoIndex, state.photos.length);
  }

  function goToPhotoIndex(nextIndex) {
    if (state.photos.length === 0) return;
    panel.flushNote();

    const clamped = Math.max(0, Math.min(state.photos.length - 1, nextIndex));
    if (clamped === state.currentPhotoIndex && state.view === VIEWS.SINGLE) {
      return;
    }
    state.currentPhotoIndex = clamped;
    const photo = state.photos[clamped];
    session.updateLastPath(photo.relPath);

    if (state.view === VIEWS.SINGLE) {
      showCurrentPhoto();
    } else {
      syncTreeToPhoto(photo.relPath);
      showPhotoContext(photo);
    }
  }

  function goToAdjacentFolder(direction) {
    if (state.photos.length === 0 || state.currentPhotoIndex < 0) return;
    const currentFolder = getFolderPath(
      state.photos[state.currentPhotoIndex].relPath,
    );

    if (direction > 0) {
      for (
        let index = state.currentPhotoIndex + 1;
        index < state.photos.length;
        index += 1
      ) {
        if (getFolderPath(state.photos[index].relPath) !== currentFolder) {
          goToPhotoIndex(index);
          return;
        }
      }
      return;
    }

    let previousFolderIndex = -1;
    for (let index = state.currentPhotoIndex - 1; index >= 0; index -= 1) {
      if (getFolderPath(state.photos[index].relPath) !== currentFolder) {
        previousFolderIndex = index;
        break;
      }
    }
    if (previousFolderIndex < 0) return;

    const targetFolder = getFolderPath(
      state.photos[previousFolderIndex].relPath,
    );
    let firstInTargetFolder = previousFolderIndex;
    while (
      firstInTargetFolder > 0 &&
      getFolderPath(state.photos[firstInTargetFolder - 1].relPath) ===
        targetFolder
    ) {
      firstInTargetFolder -= 1;
    }
    goToPhotoIndex(firstInTargetFolder);
  }

  function syncTreeToPhoto(relPath) {
    if (!state.fileTree) return;
    let expandedChanged = false;
    for (const ancestor of getAncestorFolderPaths(relPath)) {
      if (state.collapsedFolders.delete(ancestor)) {
        expandedChanged = true;
      }
    }
    if (expandedChanged) {
      state.treeRows = flattenFileTree(state.fileTree, state.collapsedFolders);
      fileTree.setRows(state.treeRows, relPath);
    }
    fileTree.setSelectedPath(relPath, { scrollIntoView: true });
    state.selectedTreeRow = fileTree.getSelectedRow();
  }

  function handleSelectTreeRow(row) {
    panel.flushNote();
    state.selectedTreeRow = row;
    if (!row) {
      panel.showEmpty();
      return;
    }

    if (row.kind === FILE_TREE_ROW_KINDS.PHOTO) {
      const idx = state.photoIndexByPath.get(row.relPath);
      if (idx !== undefined) {
        state.currentPhotoIndex = idx;
      }
      session.updateLastPath(row.relPath);
      showPhotoContext(row.entry);
    } else if (row.kind === FILE_TREE_ROW_KINDS.OTHER) {
      updateContextFolderPath(getFolderPath(row.relPath));
      panel.showNonPhoto(row.entry);
    } else if (row.kind === FILE_TREE_ROW_KINDS.FOLDER) {
      updateContextFolderPath(row.path);
      panel.showFolder(row);
    }
  }

  function toggleFolder(folderPath) {
    if (!state.fileTree) return;
    if (state.collapsedFolders.has(folderPath)) {
      state.collapsedFolders.delete(folderPath);
    } else {
      state.collapsedFolders.add(folderPath);
    }
    state.treeRows = flattenFileTree(state.fileTree, state.collapsedFolders);
    fileTree.setRows(state.treeRows, folderPath);
    state.selectedTreeRow = fileTree.getSelectedRow();
  }

  function openPhotoInSingleView(relPath) {
    panel.flushNote();
    const idx = state.photoIndexByPath.get(relPath);
    if (idx === undefined) return;
    state.currentPhotoIndex = idx;
    session.updateLastPath(relPath);
    setView(VIEWS.SINGLE, { focusContent: true });
  }

  function setView(nextView, { focusContent = false } = {}) {
    panel.flushNote();
    state.view = nextView;
    const isSingle = nextView === VIEWS.SINGLE;
    el.singleView.hidden = !isSingle;
    el.fileTreeView.hidden = isSingle;
    updateViewButtons();

    if (isSingle) {
      showCurrentPhoto();
      if (focusContent) {
        viewer.focusStage();
      }
      return;
    }

    fileTree.refresh();
    const activePhoto = state.photos[state.currentPhotoIndex];
    if (activePhoto) {
      syncTreeToPhoto(activePhoto.relPath);
      showPhotoContext(activePhoto);
    } else if (state.treeRows.length > 0) {
      const selected = fileTree.getSelectedRow() ?? state.treeRows[0];
      fileTree.setSelectedPath(selected.path, { scrollIntoView: true });
      handleSelectTreeRow(selected);
    } else {
      panel.showEmpty('이 폴더에는 파일이 없습니다.');
      updateContextFolderPath('');
    }

    if (focusContent) {
      fileTree.focus();
    }
  }

  function handleRate(rating) {
    const photo = getActivePhoto();
    if (!photo || session.isReadOnly()) return;

    const result = session.updateRating(photo, rating);
    panel.updatePhotoReview(
      photo.relPath,
      session.getPhotoReview(photo.relPath),
      {
        readOnly: session.isReadOnly(),
      },
    );
    applyEditStatus(result);
  }

  function handleNoteCommit(relPath, note) {
    if (session.isReadOnly()) return;
    const index = state.photoIndexByPath.get(relPath);
    if (index === undefined) return;
    const photo = state.photos[index];
    if (!photo) return;

    const result = session.updateNote(photo, note);
    applyEditStatus(result);
  }

  function handleExport() {
    if (!session.hasActiveSession()) return;
    panel.flushNote();

    const activePhoto =
      getActivePhoto() ?? state.photos[state.currentPhotoIndex];
    const result = session.exportCurrentRecord(activePhoto?.relPath ?? null);
    if (!result) return;

    renderStatusSnapshot(result.statusSnapshot);
    statusUI.showBanner({
      message: EXPORT_DONE_BANNER_MESSAGE,
    });
  }

  function handleRetryPermission() {
    if (!session.hasActiveSession()) return;
    panel.flushNote();
    void session.requestWritePermission();
  }

  async function handleImportFile(file) {
    if (!session.hasActiveSession()) return;
    panel.flushNote();

    const result = await session.importRecordFile(file, state.photos);
    if (!result.ok) {
      statusUI.showBanner({
        message: `가져온 파일을 읽을 수 없습니다: ${result.message}`,
        tone: 'warning',
      });
      return;
    }

    const activePhoto = getActivePhoto();
    if (activePhoto) {
      panel.updatePhotoReview(
        activePhoto.relPath,
        session.getPhotoReview(activePhoto.relPath),
        { readOnly: session.isReadOnly() },
      );
    }

    if (!result.persisted) {
      renderStatusSnapshot(result.statusSnapshot);
      showStorageErrorBanner();
      return;
    }

    if (!result.crossedWarningThreshold) {
      statusUI.showBanner({
        message: buildImportBannerMessage({
          counts: result.counts,
          reconnectedCount: result.reconnectedCount,
          orphanCount: result.orphanCount,
        }),
      });
    }
    applyEditStatus(result);
  }

  async function loadDirectoryResult(result) {
    const token = ++state.openToken;
    const photos = sortPhotos(result.entries, null, {
      field: SORT_FIELDS.PATH,
      order: SORT_ORDERS.ASC,
    });

    const openResult = await session.openFolder(result, photos, {
      askUnreadableSidecar: ({ message, canWriteSidecar }) =>
        statusUI.openDialog(
          getUnreadableSidecarDialogOptions({ message, canWriteSidecar }),
        ),
      askAlbumCandidate: ({ folderName, matchedCount }) =>
        statusUI.openDialog({
          title: '이전 앨범 기록과 일치하는 사진이 있습니다',
          message: `'${folderName}' 기록과 사진 ${formatNumber(matchedCount)}장이 일치합니다.`,
          details:
            '이전 기록으로 이어서 작업하거나 새 앨범으로 시작할 수 있습니다.',
          confirmLabel: '이 기록으로 잇기',
          cancelLabel: '새 앨범으로 시작',
        }),
      askRestoreBrowser: ({ count }) =>
        statusUI.openDialog({
          title: '기록 파일이 없습니다',
          message: `기록 파일이 없습니다. 이 브라우저에 보관된 ${formatNumber(count)}건을 복원할까요?`,
          details:
            '새로 시작하면 이 브라우저에 보관된 이 앨범의 기록을 비우고 시작합니다.',
          confirmLabel: '복원',
          cancelLabel: '새로 시작',
        }),
    });

    if (token !== state.openToken) return;
    if (openResult.cancelled) {
      if (
        openResult.backupError !== null &&
        openResult.backupError !== undefined
      ) {
        returnToLanding(
          buildBackupFailedLandingMessage(openResult.backupError),
        );
      } else {
        returnToLanding();
      }
      return;
    }

    const entries = [...result.entries];
    if (
      openResult.backupEntry &&
      !entries.some(
        (entry) => entry && entry.relPath === openResult.backupEntry.relPath,
      )
    ) {
      entries.push(openResult.backupEntry);
    }

    state.rootName = result.rootName;
    state.entries = entries;
    state.photos = photos;
    state.photoIndexByPath = new Map(
      state.photos.map((photo, index) => [photo.relPath, index]),
    );
    state.fileTree = buildFileTree(state.entries);
    state.collapsedFolders = new Set();
    state.treeRows = flattenFileTree(state.fileTree, state.collapsedFolders);
    state.decodedResolutions.clear();
    state.selectedTreeRow = null;
    state.currentPhotoIndex = openResult.initialIndex;

    el.topbarFolderName.textContent = state.rootName;
    el.topbarFolderName.title = state.rootName;

    fileTree.reset();
    fileTree.setRows(
      state.treeRows,
      state.photos[state.currentPhotoIndex]?.relPath ??
        state.treeRows[0]?.path ??
        null,
    );

    statusUI.reset();
    renderStatusSnapshot(openResult.statusSnapshot);
    setScreen('workspace');

    if (state.entries.length > 0 && state.photos.length === 0) {
      setView(VIEWS.FILES, { focusContent: true });
    } else {
      setView(VIEWS.SINGLE, { focusContent: true });
    }

    showOpenResultBanner(openResult);
    session.startInitialSync();
  }

  async function refreshRecentFolders() {
    try {
      const items = await getRecentFolders();
      recentFoldersUI.render(
        items.map((item) => ({
          ...item,
          canReopenByHandle: canReopenDirectoryHandle(item.directoryHandle),
        })),
      );
    } catch {
      recentFoldersUI.render([]);
    }
  }

  async function reopenRecentFolder(item) {
    showLandingError('');
    const handle = item?.directoryHandle;
    if (!handle) {
      await triggerOpenFolderPicker();
      return;
    }

    try {
      const permission = await requestReopenDirectoryPermission(handle);
      if (permission === 'denied') {
        showLandingError(RECENT_FOLDER_READ_DENIED_MESSAGE);
        return;
      }

      await runCountedScan((options) => scanDirectoryHandle(handle, options));
    } catch (error) {
      const reason = getFolderOpenErrorMessage(error);
      showLandingError(`폴더를 열지 못했습니다: ${reason}`);
    }
  }

  function returnToLanding(errorMessage = '') {
    state.openToken += 1;
    if (state.scanAbortController) {
      state.scanAbortController.abort();
      state.scanAbortController = null;
    }

    panel.flushNote();
    const closePromise = session.closeSession();
    statusUI.reset();
    viewer.reset();
    fileTree.reset();
    panel.showEmpty();

    state.rootName = '';
    state.entries = [];
    state.photos = [];
    state.photoIndexByPath.clear();
    state.fileTree = null;
    state.treeRows = [];
    state.collapsedFolders.clear();
    state.currentPhotoIndex = -1;
    state.selectedTreeRow = null;
    state.decodedResolutions.clear();

    el.folderInput.value = '';
    setScreen('landing');
    showLandingError(errorMessage);
    el.openFolderBtn.focus({ preventScroll: true });

    void closePromise.then(() => {
      if (state.screen === 'landing') {
        void refreshRecentFolders();
      }
    });
  }

  async function runCountedScan(scanFn) {
    showLandingError('');
    const controller = new AbortController();
    state.scanAbortController = controller;
    showCountedLoading();

    try {
      const result = await scanFn({
        signal: controller.signal,
        onProgress: updateLoadingCounts,
      });
      if (state.scanAbortController !== controller) return;
      state.scanAbortController = null;
      await loadDirectoryResult(result);
    } catch (error) {
      if (state.scanAbortController === controller) {
        state.scanAbortController = null;
      }
      if (isAbortError(error)) {
        returnToLanding();
        return;
      }
      const reason = getFolderOpenErrorMessage(error);
      returnToLanding(`폴더를 열지 못했습니다: ${reason}`);
    }
  }

  async function triggerOpenFolderPicker() {
    showLandingError('');

    if (useDirectoryPicker) {
      try {
        const picked = await pickDirectoryHandle();
        if (picked.cancelled || !picked.handle) return;
        await runCountedScan((options) =>
          scanDirectoryHandle(picked.handle, options),
        );
      } catch (error) {
        const reason = getFolderOpenErrorMessage(
          error,
          '폴더를 선택할 수 없습니다.',
        );
        showLandingError(`폴더를 열지 못했습니다: ${reason}`);
      }
      return;
    }

    el.folderInput.value = '';
    // Only pre-display indeterminate loading when the browser supports the input
    // cancel event, so cancelling the native dialog never strands the user.
    if (supportsFileInputCancelEvent()) {
      showIndeterminateLoading();
    }
    el.folderInput.click();
  }

  el.openFolderBtn.addEventListener('click', () => {
    void triggerOpenFolderPicker();
  });

  el.folderInput.addEventListener('cancel', () => {
    if (state.screen === 'loading') {
      returnToLanding();
    }
  });

  el.folderInput.addEventListener('change', () => {
    const files = el.folderInput.files;
    if (!files || files.length === 0) {
      returnToLanding();
      return;
    }

    showIndeterminateLoading();
    requestAnimationFrame(() => {
      try {
        const result = readDirectoryFileList(files);
        void loadDirectoryResult(result).catch((error) => {
          const reason = getFolderOpenErrorMessage(
            error,
            '폴더 목록을 읽는 중 오류가 발생했습니다.',
          );
          returnToLanding(`폴더를 열지 못했습니다: ${reason}`);
        });
      } catch (error) {
        const reason = getFolderOpenErrorMessage(
          error,
          '폴더 목록을 읽는 중 오류가 발생했습니다.',
        );
        returnToLanding(`폴더를 열지 못했습니다: ${reason}`);
      }
    });
  });

  el.loadingCancelBtn.addEventListener('click', () => {
    if (state.scanAbortController) {
      state.scanAbortController.abort();
    } else {
      returnToLanding();
    }
  });

  el.changeFolderBtn.addEventListener('click', () => {
    returnToLanding();
  });

  el.viewSingleBtn.addEventListener('click', (event) => {
    const fromPointer = event.detail > 0;
    setView(VIEWS.SINGLE, { focusContent: fromPointer });
  });

  el.viewFilesBtn.addEventListener('click', (event) => {
    const fromPointer = event.detail > 0;
    setView(VIEWS.FILES, { focusContent: fromPointer });
  });

  // Prevent accidental browser file navigation on drops across all screens.
  window.addEventListener('dragover', (event) => {
    event.preventDefault();
  });

  window.addEventListener('drop', (event) => {
    event.preventDefault();
  });

  let dragDepth = 0;

  el.dropZone.addEventListener('dragenter', (event) => {
    event.preventDefault();
    dragDepth += 1;
    el.dropZone.classList.add('is-dragover');
  });

  el.dropZone.addEventListener('dragover', (event) => {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
  });

  el.dropZone.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      el.dropZone.classList.remove('is-dragover');
    }
  });

  el.dropZone.addEventListener('drop', (event) => {
    event.preventDefault();
    dragDepth = 0;
    el.dropZone.classList.remove('is-dragover');

    const dropSource = extractDropSource(event.dataTransfer);
    void runCountedScan((options) => scanDropSource(dropSource, options));
  });

  bindShortcuts({
    isWorkspaceActive: () => state.screen === 'workspace',
    getView: () => state.view,
    isModalOpen: () => statusUI.isDialogOpen(),
    isPopoverOpen: () => statusUI.isPopoverOpen(),
    onClosePopover: () => statusUI.closePopover({ returnFocus: true }),
    hasPhotos: () => state.photos.length > 0,
    canEditActivePhoto,
    canOpenSelectedPhoto: () => {
      const selected = fileTree.getSelectedRow();
      return Boolean(selected && selected.kind === FILE_TREE_ROW_KINDS.PHOTO);
    },
    onPrevPhoto: () => goToPhotoIndex(state.currentPhotoIndex - 1),
    onNextPhoto: () => goToPhotoIndex(state.currentPhotoIndex + 1),
    onFirstPhoto: () => goToPhotoIndex(0),
    onLastPhoto: () => goToPhotoIndex(state.photos.length - 1),
    onPrevFolder: () => goToAdjacentFolder(-1),
    onNextFolder: () => goToAdjacentFolder(1),
    onToggleFilesView: () =>
      setView(state.view === VIEWS.FILES ? VIEWS.SINGLE : VIEWS.FILES, {
        focusContent: true,
      }),
    onOpenSingleView: () => {
      const selected = fileTree.getSelectedRow();
      if (selected && selected.kind === FILE_TREE_ROW_KINDS.PHOTO) {
        openPhotoInSingleView(selected.relPath);
      }
    },
    onRate: (rating) => handleRate(rating),
    onFocusNote: () => {
      panel.focusNote();
    },
    onExitNote: () => {
      panel.flushNote();
      focusActiveView();
    },
    onSaveNoteAndNext: () => {
      panel.flushNote();
      if (
        state.currentPhotoIndex >= 0 &&
        state.currentPhotoIndex < state.photos.length - 1
      ) {
        goToPhotoIndex(state.currentPhotoIndex + 1);
      }
      focusActiveView();
    },
  });

  document.addEventListener('visibilitychange', () => {
    if (
      document.visibilityState !== 'hidden' ||
      state.screen !== 'workspace' ||
      !session.hasActiveSession()
    ) {
      return;
    }
    panel.flushNote();
    session.flushOnHidden();
  });

  window.addEventListener('beforeunload', (event) => {
    if (state.screen !== 'workspace' || !session.hasActiveSession()) return;
    panel.flushNote();
    if (!session.needsLeaveConfirmation()) return;
    statusUI.emphasizePill();
    event.preventDefault();
    event.returnValue = '';
  });

  window.addEventListener('pagehide', () => {
    if (!session.hasActiveSession()) return;
    panel.flushNote();
    session.closeSession();
  });

  void refreshRecentFolders();
}

init();
