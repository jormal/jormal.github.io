import {
  FILE_TREE_ROW_KINDS,
  SORT_FIELDS,
  SORT_ORDERS,
  buildFileTree,
  flattenFileTree,
  sortPhotos,
} from './core/filter.js';
import { VIEWS } from './core/keymap.js';
import { getFolderPath } from './core/keys.js';
import { SIDECAR_FILENAME } from './core/schema.js';
import { getGridVerticalTargetIndex } from './core/viewport.js';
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
import { createThumbnailController } from './thumbnail-controller.js';
import { bindDropZone } from './ui/drop-zone.js';
import { getAppElements } from './ui/elements.js';
import { createFileTree } from './ui/file-tree.js';
import {
  EXPORT_DONE_BANNER_MESSAGE,
  GRID_EMPTY_NO_FILES_MESSAGE,
  GRID_EMPTY_NO_PHOTOS_MESSAGE,
  RECENT_FOLDER_READ_DENIED_MESSAGE,
  SIDECAR_CREATED_BANNER_MESSAGE,
  buildBackupFailedLandingMessage,
  buildFolderOpenFailedMessage,
  buildImportBannerMessage,
  buildImportErrorBannerMessage,
  formatFolderHeaderLabel,
  formatThumbnailProgress,
  getAlbumCandidateDialogOptions,
  getOpenResultBannerOptions,
  getRestoreBrowserDialogOptions,
  getStorageErrorBannerOptions,
  getUnexportedThresholdBannerOptions,
  getUnreadableSidecarDialogOptions,
  getWriteErrorBannerOptions,
} from './ui/messages.js';
import { bindPanelResizer, createInfoPanel } from './ui/panel.js';
import { createRecentFoldersUI } from './ui/recent-folders.js';
import { createScreenUI } from './ui/screens.js';
import { bindShortcuts } from './ui/shortcuts.js';
import { createStatusUI } from './ui/status.js';
import { createStripGrid } from './ui/strip-grid.js';
import { createViewer } from './ui/viewer.js';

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
  const el = getAppElements();
  const screens = createScreenUI({
    bodyEl: el.body,
    landingHeaderEl: el.landingHeader,
    workspaceTopbarEl: el.workspaceTopbar,
    landingScreenEl: el.landingScreen,
    unsupportedNoticeEl: el.unsupportedNotice,
    unsupportedListEl: el.unsupportedList,
    landingActionsEl: el.landingActions,
    noticePickerEl: el.noticePicker,
    noticeWebkitdirectoryEl: el.noticeWebkitdirectory,
    landingErrorEl: el.landingError,
    loadingScreenEl: el.loadingScreen,
    loadingCountedEl: el.loadingCounted,
    loadingCountsEl: el.loadingCounts,
    loadingIndeterminateEl: el.loadingIndeterminate,
    workspaceScreenEl: el.workspaceScreen,
  });

  const missingCapabilities = detectMissingCapabilities();
  if (missingCapabilities.length > 0) {
    screens.showUnsupportedCapabilities(missingCapabilities);
    return;
  }

  const useDirectoryPicker = supportsDirectoryPicker();
  screens.setPickerNoticeMode(useDirectoryPicker);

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
    lastDirection: 1,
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
    statusUI.showBanner(getStorageErrorBannerOptions());
  }

  function showUnexportedThresholdBanner() {
    statusUI.showBanner(
      getUnexportedThresholdBannerOptions({ onExport: () => handleExport() }),
    );
  }

  function showWriteErrorBanner(writeError) {
    statusUI.showBanner(
      getWriteErrorBannerOptions({
        writeError,
        onRetry: () => session.retryFolderWrite(),
        onExport: () => handleExport(),
      }),
    );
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
      stripGrid.refreshVisibleTiles();
      renderStatusSnapshot(session.getStatusSnapshot());
    },
  });

  function renderThumbnailProgress(progress) {
    if (!progress || !progress.shouldShow || state.screen !== 'workspace') {
      el.thumbnailProgress.hidden = true;
      el.thumbnailProgress.textContent = '';
      return;
    }
    el.thumbnailProgress.textContent = formatThumbnailProgress(progress);
    el.thumbnailProgress.hidden = false;
  }

  const thumbnails = createThumbnailController({
    onThumbnailUpdated: (relPath) => {
      if (state.screen === 'workspace') {
        stripGrid.updateTile(relPath);
      }
    },
    onProgressChange: renderThumbnailProgress,
  });

  const stripGrid = createStripGrid({
    filmstripEl: el.filmstrip,
    filmstripScrollEl: el.filmstripScroll,
    filmstripSpacerEl: el.filmstripSpacer,
    filmstripTilesEl: el.filmstripTiles,
    gridViewEl: el.gridView,
    gridFolderHeaderEl: el.gridFolderHeader,
    gridScrollEl: el.gridScroll,
    gridSpacerEl: el.gridSpacer,
    gridTilesEl: el.gridTiles,
    gridEmptyEl: el.gridEmpty,
    gridSizeSwitchEl: el.gridSizeSwitch,
    gridSizeSBtnEl: el.gridSizeSBtn,
    gridSizeMBtnEl: el.gridSizeMBtn,
    getReview: (relPath) => session.getPhotoReview(relPath),
    getThumbnailState: (relPath) => thumbnails.getThumbnailState(relPath),
    markThumbnailUsed: (relPath) => thumbnails.markThumbnailUsed(relPath),
    onSelectPhoto: (index) => goToPhotoIndex(index),
    onOpenPhoto: (index) => {
      goToPhotoIndex(index);
      setView(VIEWS.SINGLE, { focusContent: true });
    },
    onViewportChange: ({
      visibleStart,
      visibleEnd,
      renderedPaths,
      visiblePaths,
      itemsPerScreen,
    }) => {
      thumbnails.syncViewport({
        renderedPaths,
        visiblePaths,
        itemsPerScreen,
      });
      thumbnails.updateContext({
        anchorIndex: Math.max(0, state.currentPhotoIndex),
        direction: state.lastDirection,
        visibleStart,
        visibleEnd,
      });
    },
    onReturnFocusToStage: () => viewer.focusStage(),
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
    } else if (state.view === VIEWS.GRID) {
      stripGrid.focusGrid();
    } else {
      fileTree.focus();
    }
  }

  function getActivePhoto() {
    if (state.view === VIEWS.SINGLE || state.view === VIEWS.GRID) {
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
    const bannerOptions = getOpenResultBannerOptions(openResult, {
      hasPhotos: state.photos.length > 0,
      onExport: () => handleExport(),
      onJumpToFirstUnrated: () => {
        const idx = session.getFirstUnratedIndex(state.photos);
        if (idx >= 0) goToPhotoIndex(idx);
      },
      onJumpToFirst: () => goToPhotoIndex(0),
    });
    if (bannerOptions) {
      statusUI.showBanner(bannerOptions);
    }
  }

  function setScreen(nextScreen) {
    state.screen = nextScreen;
    screens.applyScreen(nextScreen);
    if (nextScreen !== 'workspace') {
      statusUI.hideBanner();
      statusUI.closePopover();
    }
  }

  function showCountedLoading() {
    screens.showCountedLoading();
    setScreen('loading');
  }

  function showIndeterminateLoading() {
    screens.showIndeterminateLoading();
    setScreen('loading');
  }

  function updateContextFolderPath(folderPath) {
    const label = formatFolderHeaderLabel(folderPath, state.rootName);
    el.contextFolderPath.textContent = label;
    el.contextFolderPath.title = folderPath || state.rootName;
  }

  function getEmptyPhotoMessage() {
    return state.entries.length === 0
      ? GRID_EMPTY_NO_FILES_MESSAGE
      : GRID_EMPTY_NO_PHOTOS_MESSAGE;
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
    const isGrid = state.view === VIEWS.GRID;
    const isFiles = state.view === VIEWS.FILES;
    el.viewSingleBtn.classList.toggle('is-active', isSingle);
    el.viewSingleBtn.setAttribute('aria-pressed', isSingle ? 'true' : 'false');
    el.viewGridBtn.classList.toggle('is-active', isGrid);
    el.viewGridBtn.setAttribute('aria-pressed', isGrid ? 'true' : 'false');
    el.viewFilesBtn.classList.toggle('is-active', isFiles);
    el.viewFilesBtn.setAttribute('aria-pressed', isFiles ? 'true' : 'false');
  }

  function showCurrentPhoto() {
    if (state.photos.length === 0) {
      const message = getEmptyPhotoMessage();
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
    if (
      clamped === state.currentPhotoIndex &&
      (state.view === VIEWS.SINGLE || state.view === VIEWS.GRID)
    ) {
      return;
    }

    if (clamped !== state.currentPhotoIndex) {
      state.lastDirection = clamped > state.currentPhotoIndex ? 1 : -1;
    }
    state.currentPhotoIndex = clamped;
    const photo = state.photos[clamped];
    session.updateLastPath(photo.relPath);

    if (state.view === VIEWS.SINGLE) {
      showCurrentPhoto();
      stripGrid.setCurrentIndex(clamped);
    } else if (state.view === VIEWS.GRID) {
      stripGrid.setCurrentIndex(clamped);
      showPhotoContext(photo);
    } else {
      syncTreeToPhoto(photo.relPath);
      showPhotoContext(photo);
    }

    thumbnails.updateContext({
      anchorIndex: clamped,
      direction: state.lastDirection,
    });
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
        if (idx !== state.currentPhotoIndex) {
          state.lastDirection = idx > state.currentPhotoIndex ? 1 : -1;
        }
        state.currentPhotoIndex = idx;
        stripGrid.setCurrentIndex(idx, { scrollIntoView: false });
        thumbnails.updateContext({
          anchorIndex: idx,
          direction: state.lastDirection,
          visibleStart: idx,
          visibleEnd: idx + 1,
        });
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
    const isGrid = nextView === VIEWS.GRID;
    const isFiles = nextView === VIEWS.FILES;

    el.singlePane.hidden = !isSingle;
    el.gridView.hidden = !isGrid;
    el.fileTreeView.hidden = !isFiles;
    updateViewButtons();
    stripGrid.setView(nextView);

    if (isSingle) {
      showCurrentPhoto();
      if (focusContent) {
        viewer.focusStage();
      }
      return;
    }

    if (isGrid) {
      const activePhoto = state.photos[state.currentPhotoIndex];
      if (activePhoto) {
        showPhotoContext(activePhoto);
      } else {
        panel.showEmpty(getEmptyPhotoMessage());
        updateContextFolderPath('');
      }
      if (focusContent) {
        stripGrid.focusGrid();
      }
      return;
    }

    const anchor = Math.max(0, state.currentPhotoIndex);
    thumbnails.updateContext({
      anchorIndex: anchor,
      direction: state.lastDirection,
      visibleStart: anchor,
      visibleEnd: Math.min(state.photos.length, anchor + 1),
    });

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
      panel.showEmpty(GRID_EMPTY_NO_FILES_MESSAGE);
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
    stripGrid.updateTile(photo.relPath);
    applyEditStatus(result);
  }

  function handleNoteCommit(relPath, note) {
    if (session.isReadOnly()) return;
    const index = state.photoIndexByPath.get(relPath);
    if (index === undefined) return;
    const photo = state.photos[index];
    if (!photo) return;

    const result = session.updateNote(photo, note);
    stripGrid.updateTile(photo.relPath);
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
        message: buildImportErrorBannerMessage(result.message),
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
    stripGrid.refreshVisibleTiles();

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
      askAlbumCandidate: (candidate) =>
        statusUI.openDialog(getAlbumCandidateDialogOptions(candidate)),
      askRestoreBrowser: (info) =>
        statusUI.openDialog(getRestoreBrowserDialogOptions(info)),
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
    state.lastDirection = 1;

    el.topbarFolderName.textContent = state.rootName;
    el.topbarFolderName.title = state.rootName;

    thumbnails.reset();
    stripGrid.reset();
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

    const initialAnchor = Math.max(0, state.currentPhotoIndex);
    thumbnails.startSession({
      albumId: session.getAlbumId(),
      photos: state.photos,
      context: {
        anchorIndex: initialAnchor,
        direction: 1,
        visibleStart: initialAnchor,
        visibleEnd: Math.min(state.photos.length, initialAnchor + 1),
      },
    });

    stripGrid.setPhotos({
      photos: state.photos,
      rootName: state.rootName,
      currentIndex: state.currentPhotoIndex,
      emptyMessage: getEmptyPhotoMessage(),
    });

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
    screens.showLandingError('');
    const handle = item?.directoryHandle;
    if (!handle) {
      await triggerOpenFolderPicker();
      return;
    }

    try {
      const permission = await requestReopenDirectoryPermission(handle);
      if (permission === 'denied') {
        screens.showLandingError(RECENT_FOLDER_READ_DENIED_MESSAGE);
        return;
      }

      await runCountedScan((options) => scanDirectoryHandle(handle, options));
    } catch (error) {
      screens.showLandingError(buildFolderOpenFailedMessage(error));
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
    thumbnails.reset();
    stripGrid.reset();
    statusUI.reset();
    viewer.reset();
    fileTree.reset();
    panel.showEmpty();

    state.view = VIEWS.SINGLE;
    state.rootName = '';
    state.entries = [];
    state.photos = [];
    state.photoIndexByPath.clear();
    state.fileTree = null;
    state.treeRows = [];
    state.collapsedFolders.clear();
    state.currentPhotoIndex = -1;
    state.lastDirection = 1;
    state.selectedTreeRow = null;
    state.decodedResolutions.clear();

    el.singlePane.hidden = false;
    el.gridView.hidden = true;
    el.fileTreeView.hidden = true;
    updateViewButtons();

    el.folderInput.value = '';
    setScreen('landing');
    screens.showLandingError(errorMessage);
    el.openFolderBtn.focus({ preventScroll: true });

    void closePromise.then(() => {
      if (state.screen === 'landing') {
        void refreshRecentFolders();
      }
    });
  }

  async function runCountedScan(scanFn) {
    screens.showLandingError('');
    const controller = new AbortController();
    state.scanAbortController = controller;
    showCountedLoading();

    try {
      const result = await scanFn({
        signal: controller.signal,
        onProgress: screens.updateLoadingCounts,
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
      returnToLanding(buildFolderOpenFailedMessage(error));
    }
  }

  async function triggerOpenFolderPicker() {
    screens.showLandingError('');

    if (useDirectoryPicker) {
      try {
        const picked = await pickDirectoryHandle();
        if (picked.cancelled || !picked.handle) return;
        await runCountedScan((options) =>
          scanDirectoryHandle(picked.handle, options),
        );
      } catch (error) {
        screens.showLandingError(
          buildFolderOpenFailedMessage(error, '폴더를 선택할 수 없습니다.'),
        );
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
          returnToLanding(
            buildFolderOpenFailedMessage(
              error,
              '폴더 목록을 읽는 중 오류가 발생했습니다.',
            ),
          );
        });
      } catch (error) {
        returnToLanding(
          buildFolderOpenFailedMessage(
            error,
            '폴더 목록을 읽는 중 오류가 발생했습니다.',
          ),
        );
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

  el.viewGridBtn.addEventListener('click', (event) => {
    const fromPointer = event.detail > 0;
    setView(VIEWS.GRID, { focusContent: fromPointer });
  });

  el.viewFilesBtn.addEventListener('click', (event) => {
    const fromPointer = event.detail > 0;
    setView(VIEWS.FILES, { focusContent: fromPointer });
  });

  bindDropZone({
    dropZoneEl: el.dropZone,
    onDrop: (dataTransfer) => {
      const dropSource = extractDropSource(dataTransfer);
      void runCountedScan((options) => scanDropSource(dropSource, options));
    },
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
      if (state.view === VIEWS.GRID) {
        return (
          state.photos.length > 0 &&
          state.currentPhotoIndex >= 0 &&
          state.currentPhotoIndex < state.photos.length
        );
      }
      const selected = fileTree.getSelectedRow();
      return Boolean(selected && selected.kind === FILE_TREE_ROW_KINDS.PHOTO);
    },
    onPrevPhoto: () => goToPhotoIndex(state.currentPhotoIndex - 1),
    onNextPhoto: () => goToPhotoIndex(state.currentPhotoIndex + 1),
    onGridPrevRow: () => {
      const target = getGridVerticalTargetIndex({
        currentIndex: state.currentPhotoIndex,
        columns: stripGrid.getGridColumns(),
        totalCount: state.photos.length,
        deltaRows: -1,
      });
      if (target >= 0) goToPhotoIndex(target);
    },
    onGridNextRow: () => {
      const target = getGridVerticalTargetIndex({
        currentIndex: state.currentPhotoIndex,
        columns: stripGrid.getGridColumns(),
        totalCount: state.photos.length,
        deltaRows: 1,
      });
      if (target >= 0) goToPhotoIndex(target);
    },
    onFirstPhoto: () => goToPhotoIndex(0),
    onLastPhoto: () => goToPhotoIndex(state.photos.length - 1),
    onPrevFolder: () => goToAdjacentFolder(-1),
    onNextFolder: () => goToAdjacentFolder(1),
    onToggleGridView: () =>
      setView(state.view === VIEWS.GRID ? VIEWS.SINGLE : VIEWS.GRID, {
        focusContent: true,
      }),
    onToggleFilesView: () =>
      setView(state.view === VIEWS.FILES ? VIEWS.SINGLE : VIEWS.FILES, {
        focusContent: true,
      }),
    onOpenSingleView: () => {
      if (state.view === VIEWS.GRID) {
        const current = state.photos[state.currentPhotoIndex];
        if (current) {
          openPhotoInSingleView(current.relPath);
        }
        return;
      }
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
    thumbnails.reset();
    if (!session.hasActiveSession()) return;
    panel.flushNote();
    session.closeSession();
  });

  void refreshRecentFolders();
}

init();
