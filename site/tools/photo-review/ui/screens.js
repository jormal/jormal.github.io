import { formatLoadingCounts } from './messages.js';

export function createScreenUI({
  bodyEl,
  landingHeaderEl,
  workspaceTopbarEl,
  landingScreenEl,
  unsupportedNoticeEl,
  unsupportedListEl,
  landingActionsEl,
  noticePickerEl,
  noticeWebkitdirectoryEl,
  landingErrorEl,
  loadingScreenEl,
  loadingCountedEl,
  loadingCountsEl,
  loadingIndeterminateEl,
  workspaceScreenEl,
}) {
  const showUnsupportedCapabilities = (missingCapabilities) => {
    const fragment = document.createDocumentFragment();
    for (const label of missingCapabilities) {
      const li = document.createElement('li');
      li.textContent = label;
      fragment.append(li);
    }
    unsupportedListEl.replaceChildren(fragment);
    unsupportedNoticeEl.hidden = false;
    landingActionsEl.hidden = true;
  };

  const setPickerNoticeMode = (useDirectoryPicker) => {
    noticePickerEl.hidden = !useDirectoryPicker;
    noticeWebkitdirectoryEl.hidden = useDirectoryPicker;
  };

  const showLandingError = (message) => {
    if (!message) {
      landingErrorEl.hidden = true;
      landingErrorEl.textContent = '';
      return;
    }
    landingErrorEl.textContent = message;
    landingErrorEl.hidden = false;
  };

  const applyScreen = (nextScreen) => {
    const isWorkspace = nextScreen === 'workspace';
    bodyEl.classList.toggle('is-workspace', isWorkspace);
    landingHeaderEl.hidden = isWorkspace;
    workspaceTopbarEl.hidden = !isWorkspace;
    landingScreenEl.hidden = nextScreen !== 'landing';
    loadingScreenEl.hidden = nextScreen !== 'loading';
    workspaceScreenEl.hidden = !isWorkspace;
  };

  const updateLoadingCounts = ({ totalFiles, photoCount }) => {
    loadingCountsEl.textContent = formatLoadingCounts({
      totalFiles,
      photoCount,
    });
  };

  const showCountedLoading = () => {
    updateLoadingCounts({ totalFiles: 0, photoCount: 0 });
    loadingCountedEl.hidden = false;
    loadingIndeterminateEl.hidden = true;
  };

  const showIndeterminateLoading = () => {
    loadingCountedEl.hidden = true;
    loadingIndeterminateEl.hidden = false;
  };

  return {
    showUnsupportedCapabilities,
    setPickerNoticeMode,
    showLandingError,
    applyScreen,
    updateLoadingCounts,
    showCountedLoading,
    showIndeterminateLoading,
  };
}
