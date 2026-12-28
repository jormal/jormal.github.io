import {
  FILE_TREE_ROW_KINDS,
  SORT_FIELDS,
  SORT_ORDERS,
  buildFileTree,
  findAdjacentFolderIndex,
  findUnratedPhotoIndex,
  flattenFileTree,
  sortPhotos,
} from './core/filter.js';
import { VIEWS } from './core/keymap.js';
import { getAncestorFolderPaths, getFolderPath } from './core/keys.js';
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
import { createThumbnailController } from './thumbnail-controller.js';
import { createFilterWorkspaceController } from './filter-workspace-controller.js';
import { createPhotoListController } from './photo-list-controller.js';
import { createOriginalController } from './original-controller.js';
import { createPhotoWorkerSession } from './photo-worker-session.js';
import { createPreferenceController } from './preference-controller.js';
import { createRatingHistoryController } from './rating-history-controller.js';
import { createReviewEditController } from './review-edit-controller.js';
import { bindWorkspaceShortcuts } from './workspace-shortcuts.js';
import { createAnnouncer } from './ui/announcer.js';
import { bindDropZone } from './ui/drop-zone.js';
import { getAppElements } from './ui/elements.js';
import { createFileTree } from './ui/file-tree.js';
import {
  EXPORT_DONE_BANNER_MESSAGE,
  FILTER_EMPTY_MESSAGE,
  GRID_EMPTY_NO_FILES_MESSAGE,
  GRID_EMPTY_NO_PHOTOS_MESSAGE,
  RECENT_FOLDER_READ_DENIED_MESSAGE,
  SIDECAR_CREATED_BANNER_MESSAGE,
  buildBackupFailedLandingMessage,
  buildFolderOpenFailedMessage,
  buildImportBannerMessage,
  buildImportErrorBannerMessage,
  formatFilterAnnouncement,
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
import { createHelpDialog } from './ui/help-dialog.js';
import { bindInteractionFocusReturn } from './ui/interaction-focus.js';
import { createRatingConfirmation } from './ui/rating-confirmation.js';
import { createRatingSummary } from './ui/rating-summary.js';
import { createRecentFoldersUI } from './ui/recent-folders.js';
import { createScreenUI } from './ui/screens.js';
import { createStatusUI } from './ui/status.js';
import { createStripGrid } from './ui/strip-grid.js';
import { createViewer } from './ui/viewer.js';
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
  let ratingHistory = null;
  let help = null;
  let reviewEdit = null;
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
      refreshReviewsAfterRecordChange();
      renderStatusSnapshot(session.getStatusSnapshot());
    },
  });
  const photoList = createPhotoListController({
    getReview: (relPath) => session.getPhotoReview(relPath),
    getReviewsByPath: () => session.getPhotoReviews(),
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
  let viewer = null;
  const workerSession = createPhotoWorkerSession(() => state.entries);
  const thumbnails = createThumbnailController({
    onThumbnailUpdated: (relPath) => {
      if (state.screen === 'workspace') {
        stripGrid.updateTile(relPath);
        viewer?.updateThumbnail(relPath, thumbnails.getThumbnailState(relPath));
      }
    },
    onProgressChange: renderThumbnailProgress,
    workerPool: workerSession.workerPool,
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
    gridEmptyMessageEl: el.gridEmptyMessage,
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
  });
  const panel = createInfoPanel({
    ratingSectionEl: el.panelRatingSection,
    ratingGroupEl: el.panelRatingGroup,
    starButtons: el.panelStarButtons,
    ratingValueEl: el.panelRatingValue,
    ratingClearBtnEl: el.panelRatingClear,
    autoAdvanceBtnEl: el.panelAutoAdvance,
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
    onRate: (rating, options) => ratingHistory?.rate(rating, options),
    onToggleAutoAdvance: () => ratingHistory?.toggleAutoAdvance(),
    onNoteCommit: (relPath, note) => reviewEdit?.commitNote(relPath, note),
  });
  const ratingSummary = createRatingSummary({
    sectionEl: el.panelFilterSection,
    modeExactBtnEl: el.filterModeExact,
    modeAtLeastBtnEl: el.filterModeAtLeast,
    sortSelectEl: el.filterSortSelect,
    rowButtons: el.ratingSummaryRows,
    rowBars: el.ratingSummaryBars,
    rowCounts: el.ratingSummaryCounts,
    onToggleRating: (rating) => filterWorkspace.toggle(rating),
    onSetMode: (mode) => filterWorkspace.setMode(mode),
    onSetSort: (field) => filterWorkspace.sort(field),
  });
  bindPanelResizer({
    separatorEl: el.panelResizer,
    containerEl: el.workspaceScreen,
  });
  viewer = createViewer({
    stageEl: el.singleView,
    mediaViewportEl: el.stageMediaViewport,
    imgEl: el.stageImg,
    canvasEl: el.stageCanvas,
    errorCardEl: el.stageErrorCard,
    errorKindEl: el.stageErrorKind,
    errorNameEl: el.stageErrorName,
    errorReasonEl: el.stageErrorReason,
    emptyCardEl: el.stageEmptyCard,
    emptyMessageEl: el.stageEmptyMessage,
    emptyOpenBtn: el.emptyOpenBtn,
    captionEl: el.stageCaption,
    captionNameEl: el.stageCaptionName,
    captionCounterEl: el.stageCaptionCounter,
    captionOutsideEl: el.stageCaptionOutside,
    originalLoadingEl: el.stageOriginalLoading,
    zoomControlsEl: el.stageZoomControls,
    zoomOutBtnEl: el.stageZoomOut,
    zoomLabelEl: el.stageZoomLabel,
    zoomInBtnEl: el.stageZoomIn,
    zoomFitBtnEl: el.stageZoomFit,
    zoomOneToOneBtnEl: el.stageZoomOneToOne,
    prevBtnEl: el.stagePrevBtn,
    nextBtnEl: el.stageNextBtn,
    onPrev: () => goToPhotoIndex(state.currentPhotoIndex - 1),
    onNext: () => goToPhotoIndex(state.currentPhotoIndex + 1),
    onOpenOtherFolder: () => returnToLanding(),
    onClearFilter: () => filterWorkspace.clear(),
    onRequestOriginal: () => {
      originals.updateContext({
        photos: state.photos,
        currentIndex: state.currentPhotoIndex,
        direction: state.lastDirection,
      });
    },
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
  const originals = createOriginalController({
    onReady: viewer.showOriginal,
    onFailed: viewer.showOriginalFailure,
    workerPool: workerSession.workerPool,
    getPriorityContext: () => thumbnails.getPriorityContext(),
  });
  workerSession.setControllers({ thumbnails, originals });
  const filterWorkspace = createFilterWorkspaceController({
    photoList,
    getCurrentPath: () => getCurrentPhotoPath(),
    setVisiblePhotos: (photos, activePath) => {
      state.photos = photos;
      state.photoIndexByPath = new Map(
        photos.map((photo, index) => [photo.relPath, index]),
      );
      state.currentPhotoIndex = activePath
        ? (state.photoIndexByPath.get(activePath) ?? -1)
        : photos.length > 0
          ? 0
          : -1;
    },
    setCurrentPath: (activePath) => {
      state.currentPhotoIndex = activePath
        ? (state.photoIndexByPath.get(activePath) ?? -1)
        : state.photos.length > 0
          ? 0
          : -1;
    },
    updateVisiblePhoto: (updatedPhoto) => {
      const index = state.photoIndexByPath.get(updatedPhoto.relPath);
      if (index !== undefined) state.photos[index] = updatedPhoto;
    },
    getRootName: () => state.rootName,
    getEmptyMessage: () => getEmptyPhotoMessage(),
    isWorkspaceActive: () => state.screen === 'workspace',
    stripGrid,
    thumbnails,
    filterChipEl: el.contextFilterChip,
    gridEmptyClearBtnEl: el.gridEmptyClearBtn,
    ratingSummary,
    session,
    onShowCurrent: () => showCurrentView(),
    onFilterChanged: (count) =>
      announcer.announce(formatFilterAnnouncement(count)),
    onBeforeChange: () => ratingHistory.cancelAutoAdvance(),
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
        const allPhotos = photoList.getAllPhotos();
        const idx = findUnratedPhotoIndex(
          allPhotos,
          photoList.getRatingsByPath(),
          -1,
          1,
        );
        if (idx >= 0) revealPhotoPath(allPhotos[idx].relPath);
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
  function getCurrentPhotoPath() {
    return state.photos[state.currentPhotoIndex]?.relPath ?? null;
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
  function refreshReviewsAfterRecordChange() {
    ratingHistory.reset();
    const refreshed = photoList.refreshRatings(getCurrentPhotoPath());
    filterWorkspace.sync(refreshed, refreshed.activePath);
    showCurrentView();
    const activePhoto = getActivePhoto();
    if (activePhoto) {
      panel.updatePhotoReview(
        activePhoto.relPath,
        session.getPhotoReview(activePhoto.relPath),
        { readOnly: session.isReadOnly() },
      );
    }
    stripGrid.refreshVisibleTiles();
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
      const hasFilter = Boolean(photoList.getViewState().filter);
      const message = hasFilter ? FILTER_EMPTY_MESSAGE : getEmptyPhotoMessage();
      viewer.showEmpty(message, { clearFilter: hasFilter });
      updateContextFolderPath('');
      panel.showEmpty(message);
      return;
    }
    const photo = state.photos[state.currentPhotoIndex];
    if (!photo) return;

    showPhotoContext(photo);
    viewer.showPhoto(photo, state.currentPhotoIndex, state.photos.length, {
      thumbnail: thumbnails.getThumbnailState(photo.relPath),
      original: originals.get(photo.relPath),
    });
  }
  function showCurrentView() {
    if (state.view === VIEWS.FILES) {
      handleSelectTreeRow(fileTree.getSelectedRow());
    } else {
      showCurrentPhoto();
    }
  }
  function goToPhotoIndex(nextIndex, { isAutoAdvance = false } = {}) {
    ratingHistory.cancelAutoAdvance();
    if (state.photos.length === 0) return;
    panel.flushNote();
    const clamped = Math.max(0, Math.min(state.photos.length - 1, nextIndex));
    if (
      clamped === state.currentPhotoIndex &&
      (state.view === VIEWS.SINGLE || state.view === VIEWS.GRID)
    ) {
      return;
    }
    const fromPath = getCurrentPhotoPath();
    const requestedPath = state.photos[clamped]?.relPath ?? null;
    if (clamped !== state.currentPhotoIndex) {
      state.lastDirection = clamped > state.currentPhotoIndex ? 1 : -1;
    }
    const refreshed = photoList.onNavigate(fromPath, requestedPath, {
      isAutoAdvance,
    });
    filterWorkspace.sync(refreshed, requestedPath);
    const currentIndex = state.currentPhotoIndex;
    if (currentIndex < 0) return;
    const photo = state.photos[currentIndex];
    session.updateLastPath(photo.relPath);
    thumbnails.updateContext({
      anchorIndex: currentIndex,
      direction: state.lastDirection,
    });
    if (state.view === VIEWS.SINGLE) {
      showCurrentPhoto();
      stripGrid.setCurrentIndex(currentIndex);
    } else if (state.view === VIEWS.GRID) {
      stripGrid.setCurrentIndex(currentIndex);
      showPhotoContext(photo);
    } else {
      syncTreeToPhoto(photo.relPath);
      showPhotoContext(photo);
    }
  }
  function goToAdjacentFolder(direction) {
    const target = findAdjacentFolderIndex(
      state.photos,
      state.currentPhotoIndex,
      direction,
    );
    if (target >= 0) goToPhotoIndex(target);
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
    ratingHistory.cancelAutoAdvance();
    panel.flushNote();
    state.selectedTreeRow = row;
    if (!row) {
      panel.showEmpty();
      return;
    }
    if (row.kind === FILE_TREE_ROW_KINDS.PHOTO) {
      if (!state.photoIndexByPath.has(row.relPath)) {
        const result = photoList.retainPath(row.relPath);
        filterWorkspace.sync(result, row.relPath);
      }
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
    ratingHistory.cancelAutoAdvance();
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
  const announcer = createAnnouncer({ announcerEl: el.liveAnnouncer });
  const ratingConfirmation = createRatingConfirmation({
    confirmationEl: el.ratingConfirmation,
    messageEl: el.ratingConfirmationMessage,
    undoBtnEl: el.ratingConfirmationUndo,
    onUndo: () => ratingHistory?.undo(),
  });
  function revealPhotoPath(relPath) {
    if (!state.photoIndexByPath.has(relPath)) {
      filterWorkspace.sync(photoList.retainPath(relPath), relPath);
    }
    const index = state.photoIndexByPath.get(relPath);
    if (index !== undefined) goToPhotoIndex(index);
  }
  ratingHistory = createRatingHistoryController({
    session,
    getPhotoByPath: (relPath) => photoList.getPhotoByPath(relPath),
    getActivePhoto,
    getCurrentPath: getCurrentPhotoPath,
    getView: () => state.view,
    getCurrentIndex: () => state.currentPhotoIndex,
    getPhotoCount: () => state.photos.length,
    isNoteFocused: () => document.activeElement === el.panelNoteInput,
    goToPhotoIndex,
    revealPhotoPath,
    onRatingApplied: (relPath) => {
      const visibleResult = photoList.onRatingChanged(relPath);
      filterWorkspace.sync(visibleResult, getCurrentPhotoPath());
      viewer.updateCaptionOutside(getActivePhoto()?.outOfFilter);
      panel.updatePhotoReview(relPath, session.getPhotoReview(relPath), {
        readOnly: session.isReadOnly(),
      });
      stripGrid.updateTile(relPath);
    },
    applyEditStatus,
    onShowConfirmation: ratingConfirmation.show,
    onHideConfirmation: ratingConfirmation.hide,
    onAnnounce: announcer.announce,
    onAutoAdvanceChange: (enabled) => preferences?.setAutoAdvance(enabled),
  });
  help = createHelpDialog({
    dialogEl: el.helpDialog,
    openBtnEl: el.helpBtn,
    closeBtnEl: el.helpCloseBtn,
    singleKeyCheckboxEl: el.singleKeyDisabled,
    focusActiveView,
    onSingleKeyDisabledChange: (enabled) =>
      preferences?.setSingleKeyDisabled(enabled),
  });
  const preferences = createPreferenceController({
    onAutoAdvanceChange: (enabled) => {
      ratingHistory.setAutoAdvance(enabled);
      panel.setAutoAdvance(enabled);
    },
    onSingleKeyDisabledChange: (enabled) => {
      help.setSingleKeyDisabled(enabled);
    },
    onAnnounce: announcer.announce,
  });
  reviewEdit = createReviewEditController({
    session,
    getPhotoByPath: (relPath) => photoList.getPhotoByPath(relPath),
    onNoteCommitted: (relPath) => stripGrid.updateTile(relPath),
    applyEditStatus,
  });
  bindInteractionFocusReturn({
    rootEl: el.workspaceScreen,
    focusActiveView,
  });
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

    const result = await session.importRecordFile(
      file,
      photoList.getAllPhotos(),
    );
    if (result.cancelled) return;
    if (!result.ok) {
      statusUI.showBanner({
        message: buildImportErrorBannerMessage(result.message),
        tone: 'warning',
      });
      return;
    }

    refreshReviewsAfterRecordChange();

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
    const allPhotos = sortPhotos(result.entries, null, {
      field: SORT_FIELDS.PATH,
      order: SORT_ORDERS.ASC,
    });

    const openResult = await session.openFolder(result, allPhotos, {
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
    ratingHistory.reset();
    state.entries = entries;
    const initialPath = allPhotos[openResult.initialIndex]?.relPath ?? null;
    const selectedResult = photoList.open(
      allPhotos,
      session.getViewState(),
      initialPath,
    );
    filterWorkspace.sync(selectedResult, selectedResult.activePath);
    state.fileTree = buildFileTree(state.entries);
    state.collapsedFolders = new Set();
    state.treeRows = flattenFileTree(state.fileTree, state.collapsedFolders);
    state.decodedResolutions.clear();
    state.selectedTreeRow = null;
    state.lastDirection = 1;

    el.topbarFolderName.textContent = state.rootName;
    el.topbarFolderName.title = state.rootName;

    workerSession.reset();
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
      photos: photoList.getAllPhotos(),
      context: {
        anchorIndex: initialAnchor,
        direction: 1,
        visibleStart: initialAnchor,
        visibleEnd: Math.min(state.photos.length, initialAnchor + 1),
      },
    });

    filterWorkspace.sync(selectedResult, selectedResult.activePath);

    if (
      state.entries.length > 0 &&
      state.photos.length === 0 &&
      !photoList.getViewState().filter
    ) {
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
    ratingHistory.reset();
    const closePromise = session.closeSession();
    workerSession.reset();
    stripGrid.reset();
    statusUI.reset();
    viewer.reset();
    fileTree.reset();
    panel.showEmpty();

    state.view = VIEWS.SINGLE;
    state.rootName = '';
    state.entries = [];
    state.photos = [];
    photoList.open([], null);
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

  el.viewSingleBtn.addEventListener('click', () => {
    setView(VIEWS.SINGLE);
  });

  el.viewGridBtn.addEventListener('click', () => {
    setView(VIEWS.GRID);
  });

  el.viewFilesBtn.addEventListener('click', () => {
    setView(VIEWS.FILES);
  });

  el.contextFilterChip.addEventListener('click', () => filterWorkspace.clear());
  el.gridEmptyClearBtn.addEventListener('click', () => filterWorkspace.clear());

  bindDropZone({
    dropZoneEl: el.dropZone,
    onDrop: (dataTransfer) => {
      const dropSource = extractDropSource(dataTransfer);
      void runCountedScan((options) => scanDropSource(dropSource, options));
    },
  });

  bindWorkspaceShortcuts({
    isWorkspaceActive: () => state.screen === 'workspace',
    getView: () => state.view,
    isModalOpen: () => statusUI.isDialogOpen() || help.isOpen(),
    isSingleKeyDisabled: () => preferences.isSingleKeyDisabled(),
    isPopoverOpen: () => statusUI.isPopoverOpen(),
    onClosePopover: () => statusUI.closePopover({ returnFocus: true }),
    getPhotos: () => state.photos,
    getCurrentIndex: () => state.currentPhotoIndex,
    getRatingsByPath: () => photoList.getRatingsByPath(),
    getGridColumns: () => stripGrid.getGridColumns(),
    getSelectedTreeRow: () => fileTree.getSelectedRow(),
    canEditActivePhoto,
    goToPhotoIndex,
    goToAdjacentFolder,
    setView,
    openPhotoInSingleView,
    onFilterRating: (rating) => filterWorkspace.toggle(rating),
    onToggleFilterMode: () => filterWorkspace.toggleMode(),
    onClearFilter: () => filterWorkspace.clear(),
    onToggleZoom: () => viewer.toggleZoom(),
    onZoomIn: () => viewer.zoomIn(),
    onZoomOut: () => viewer.zoomOut(),
    onPanLeft: () => viewer.panLeft(),
    onPanRight: () => viewer.panRight(),
    onPanUp: () => viewer.panUp(),
    onPanDown: () => viewer.panDown(),
    onRate: (rating) => ratingHistory.rate(rating),
    onToggleAutoAdvance: () => ratingHistory.toggleAutoAdvance(),
    onUndo: () => ratingHistory.undo(),
    onRedo: () => ratingHistory.redo(),
    onToggleHelp: () => help.openFromShortcut(),
    onCloseModal: () => help.close(),
    onFocusNote: () => panel.focusNote(),
    flushNote: () => panel.flushNote(),
    focusActiveView,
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
    workerSession.reset();
    if (!session.hasActiveSession()) return;
    panel.flushNote();
    session.closeSession();
  });

  window.addEventListener('pageshow', (event) => {
    if (
      !event.persisted ||
      state.screen !== 'workspace' ||
      session.hasActiveSession()
    ) {
      return;
    }
    returnToLanding();
  });

  void refreshRecentFolders();
}

init();
