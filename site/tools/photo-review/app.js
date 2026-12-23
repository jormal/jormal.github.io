import {
  FILE_TREE_ROW_KINDS,
  SORT_FIELDS,
  SORT_ORDERS,
  buildFileTree,
  flattenFileTree,
  sortPhotos,
} from './core/filter.js';
import { ACTIONS, VIEWS, resolveKeyAction } from './core/keymap.js';
import { detectMissingCapabilities } from './io/capabilities.js';
import {
  extractDropSource,
  isAbortError,
  pickDirectoryHandle,
  readDirectoryFileList,
  scanDirectoryHandle,
  scanDropSource,
  supportsDirectoryPicker,
  supportsFileInputCancelEvent,
} from './io/directory.js';
import { createFileTree } from './ui/file-tree.js';
import { formatNumber } from './ui/format.js';
import { bindPanelResizer, createInfoPanel } from './ui/panel.js';
import { createViewer } from './ui/viewer.js';

function getErrorMessage(error, fallback) {
  return error instanceof Error && error.message ? error.message : fallback;
}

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

function isTextInputElement(target) {
  if (!(target instanceof Element)) return false;
  const tagName = target.tagName;
  return (
    tagName === 'INPUT' ||
    tagName === 'TEXTAREA' ||
    target.isContentEditable === true
  );
}

function isInteractiveControl(target) {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('button, a, [role="separator"]'));
}

function init() {
  const el = {
    body: document.body,
    landingHeader: document.getElementById('landing-header'),
    workspaceTopbar: document.getElementById('workspace-topbar'),
    topbarFolderName: document.getElementById('topbar-folder-name'),
    changeFolderBtn: document.getElementById('change-folder-btn'),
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
  };

  const panel = createInfoPanel({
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

      const activePhoto = state.photos[state.currentPhotoIndex];
      if (
        state.screen === 'workspace' &&
        activePhoto &&
        activePhoto.relPath === relPath
      ) {
        if (
          state.view === VIEWS.SINGLE ||
          state.selectedTreeRow?.path === relPath
        ) {
          showPhotoContext(activePhoto);
        }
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
    panel.showPhoto(photo, state.decodedResolutions.get(photo.relPath) ?? null);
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
    const clamped = Math.max(0, Math.min(state.photos.length - 1, nextIndex));
    if (clamped === state.currentPhotoIndex && state.view === VIEWS.SINGLE) {
      return;
    }
    state.currentPhotoIndex = clamped;
    if (state.view === VIEWS.SINGLE) {
      showCurrentPhoto();
    } else {
      const photo = state.photos[clamped];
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
    const idx = state.photoIndexByPath.get(relPath);
    if (idx === undefined) return;
    state.currentPhotoIndex = idx;
    setView(VIEWS.SINGLE, { focusContent: true });
  }

  function setView(nextView, { focusContent = false } = {}) {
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

  function loadDirectoryResult(result) {
    state.rootName = result.rootName;
    state.entries = result.entries;
    state.photos = sortPhotos(result.entries, null, {
      field: SORT_FIELDS.PATH,
      order: SORT_ORDERS.ASC,
    });
    state.photoIndexByPath = new Map(
      state.photos.map((photo, index) => [photo.relPath, index]),
    );
    state.fileTree = buildFileTree(result.entries);
    state.collapsedFolders = new Set();
    state.treeRows = flattenFileTree(state.fileTree, state.collapsedFolders);
    state.decodedResolutions.clear();
    state.selectedTreeRow = null;
    state.currentPhotoIndex = state.photos.length > 0 ? 0 : -1;

    el.topbarFolderName.textContent = state.rootName;
    el.topbarFolderName.title = state.rootName;

    fileTree.reset();
    fileTree.setRows(
      state.treeRows,
      state.photos[0]?.relPath ?? state.treeRows[0]?.path ?? null,
    );

    setScreen('workspace');

    if (state.entries.length > 0 && state.photos.length === 0) {
      setView(VIEWS.FILES, { focusContent: true });
    } else {
      setView(VIEWS.SINGLE, { focusContent: true });
    }
  }

  function returnToLanding(errorMessage = '') {
    if (state.scanAbortController) {
      state.scanAbortController.abort();
      state.scanAbortController = null;
    }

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
      loadDirectoryResult(result);
    } catch (error) {
      if (state.scanAbortController === controller) {
        state.scanAbortController = null;
      }
      if (isAbortError(error)) {
        returnToLanding();
        return;
      }
      const reason = getErrorMessage(
        error,
        '폴더를 읽는 중 오류가 발생했습니다.',
      );
      returnToLanding(`폴더를 열지 못했습니다: ${reason}`);
    }
  }

  el.openFolderBtn.addEventListener('click', async () => {
    showLandingError('');

    if (useDirectoryPicker) {
      try {
        const picked = await pickDirectoryHandle();
        if (picked.cancelled || !picked.handle) return;
        await runCountedScan((options) =>
          scanDirectoryHandle(picked.handle, options),
        );
      } catch (error) {
        const reason = getErrorMessage(error, '폴더를 선택할 수 없습니다.');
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
        loadDirectoryResult(result);
      } catch (error) {
        const reason = getErrorMessage(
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
    runCountedScan((options) => scanDropSource(dropSource, options));
  });

  document.addEventListener('keydown', (event) => {
    if (state.screen !== 'workspace') return;

    const target = event.target;
    const isTextInput = isTextInputElement(target);

    // Keep native Space/Enter activation on focused buttons, links, and separators (D46).
    if (
      isInteractiveControl(target) &&
      (event.code === 'Space' ||
        event.code === 'Enter' ||
        event.key === 'Enter')
    ) {
      return;
    }

    const action = resolveKeyAction(event, {
      view: state.view,
      isTextInput,
      isModalOpen: false,
      singleKeyDisabled: false,
    });

    if (!action) return;

    switch (action) {
      case ACTIONS.PREV_PHOTO:
        if (state.photos.length === 0) return;
        event.preventDefault();
        goToPhotoIndex(state.currentPhotoIndex - 1);
        break;
      case ACTIONS.NEXT_PHOTO:
        if (state.photos.length === 0) return;
        event.preventDefault();
        goToPhotoIndex(state.currentPhotoIndex + 1);
        break;
      case ACTIONS.FIRST_PHOTO:
        if (state.photos.length === 0) return;
        event.preventDefault();
        goToPhotoIndex(0);
        break;
      case ACTIONS.LAST_PHOTO:
        if (state.photos.length === 0) return;
        event.preventDefault();
        goToPhotoIndex(state.photos.length - 1);
        break;
      case ACTIONS.PREV_FOLDER:
        if (state.photos.length === 0) return;
        event.preventDefault();
        goToAdjacentFolder(-1);
        break;
      case ACTIONS.NEXT_FOLDER:
        if (state.photos.length === 0) return;
        event.preventDefault();
        goToAdjacentFolder(1);
        break;
      case ACTIONS.TOGGLE_FILES_VIEW:
        event.preventDefault();
        setView(state.view === VIEWS.FILES ? VIEWS.SINGLE : VIEWS.FILES, {
          focusContent: true,
        });
        break;
      case ACTIONS.OPEN_SINGLE_VIEW:
        if (state.view === VIEWS.FILES) {
          const selected = fileTree.getSelectedRow();
          if (selected && selected.kind === FILE_TREE_ROW_KINDS.PHOTO) {
            event.preventDefault();
            openPhotoInSingleView(selected.relPath);
          }
        }
        break;
      default:
        // Actions belonging to later stages are ignored without preventing defaults.
        break;
    }
  });
}

init();
