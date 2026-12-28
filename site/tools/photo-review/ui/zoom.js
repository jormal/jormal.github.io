import {
  clampViewportTransform,
  getNormalizedCenter,
  getZoomBounds,
  getZoomStep,
  isAtFitScale,
  isAtScale,
  restoreViewportFromNormalizedCenter,
  shouldSetFitIntentOnZoomStep,
  zoomViewportAtPoint,
} from '../core/viewport.js';
import { formatZoomLabel, ORIGINAL_LOADING_MESSAGE } from './messages.js';

function hasDimensions(source) {
  return Boolean(source?.width > 0 && source?.height > 0);
}

export function createZoom({
  stageEl,
  mediaViewportEl,
  mediaEl,
  controlsEl,
  originalLoadingEl,
  zoomOutBtnEl,
  zoomLabelEl,
  zoomInBtnEl,
  zoomFitBtnEl,
  zoomOneToOneBtnEl,
}) {
  let currentMediaEl = mediaEl;
  let displayedDimensions = null;
  let originalReady = false;
  let viewport = { scale: 1, panX: 0, panY: 0, isFit: true };
  let viewportIntent = {
    scale: 1,
    isFit: true,
    normalizedCenter: { x: 0.5, y: 0.5 },
  };
  let drag = null;

  const getViewportSize = () => {
    const rect = mediaViewportEl.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  };
  const hasViewportSize = (size = getViewportSize()) =>
    size.width > 0 && size.height > 0;
  const hide = () => {
    controlsEl.hidden = true;
    originalLoadingEl.hidden = true;
    stageEl.classList.remove('is-pannable', 'is-dragging');
  };
  const getClampedViewport = (next = viewport) => {
    if (!displayedDimensions) return next;
    const size = getViewportSize();
    if (!hasViewportSize(size)) return next;
    const clamped = clampViewportTransform({
      ...next,
      imageWidth: displayedDimensions.width,
      imageHeight: displayedDimensions.height,
      viewportWidth: size.width,
      viewportHeight: size.height,
    });
    return { ...clamped, isFit: Boolean(next.isFit) };
  };
  const updateUi = () => {
    if (!displayedDimensions) {
      hide();
      return;
    }
    const size = getViewportSize();
    if (!hasViewportSize(size)) return;
    const bounds = getZoomBounds({
      imageWidth: displayedDimensions.width,
      imageHeight: displayedDimensions.height,
      viewportWidth: size.width,
      viewportHeight: size.height,
    });
    const previous = getZoomStep({
      scale: viewport.scale,
      fitScale: bounds.fitScale,
      direction: -1,
    });
    const next = getZoomStep({
      scale: viewport.scale,
      fitScale: bounds.fitScale,
      direction: 1,
    });
    const atFit = isAtFitScale(viewport.scale, bounds.fitScale);
    const atOneToOne = isAtScale(viewport.scale, 1);
    const canPan = viewport.maxPanX > 0 || viewport.maxPanY > 0;

    controlsEl.hidden = false;
    originalLoadingEl.hidden = originalReady;
    originalLoadingEl.textContent = ORIGINAL_LOADING_MESSAGE;
    zoomLabelEl.textContent = formatZoomLabel(viewport.scale, atFit);
    zoomOutBtnEl.disabled = previous === viewport.scale;
    zoomInBtnEl.disabled = next === viewport.scale;
    zoomFitBtnEl.setAttribute('aria-pressed', atFit ? 'true' : 'false');
    zoomOneToOneBtnEl.setAttribute(
      'aria-pressed',
      atOneToOne ? 'true' : 'false',
    );
    zoomOneToOneBtnEl.disabled = !originalReady;
    stageEl.classList.toggle('is-pannable', canPan);
  };
  const rememberViewportIntent = () => {
    if (!displayedDimensions) return;
    viewportIntent = {
      scale: viewport.scale,
      isFit: viewport.isFit,
      normalizedCenter: getNormalizedCenter({
        ...viewport,
        imageWidth: displayedDimensions.width,
        imageHeight: displayedDimensions.height,
      }),
    };
  };
  const applyViewport = (
    next = viewport,
    { remember = originalReady } = {},
  ) => {
    if (!displayedDimensions) return;
    viewport = getClampedViewport(next);
    if (remember) rememberViewportIntent();
    currentMediaEl.style.transform = `translate3d(${viewport.panX}px, ${viewport.panY}px, 0) scale(${viewport.scale})`;
    updateUi();
  };
  const setZoom = (scale, point = null, isFit = false) => {
    if (!displayedDimensions) return false;
    const size = getViewportSize();
    if (!hasViewportSize(size)) return false;
    const target = point
      ? zoomViewportAtPoint({
          ...viewport,
          nextScale: scale,
          pointX: point.x,
          pointY: point.y,
          imageWidth: displayedDimensions.width,
          imageHeight: displayedDimensions.height,
          viewportWidth: size.width,
          viewportHeight: size.height,
        })
      : { ...viewport, scale };
    applyViewport({ ...target, isFit }, { remember: true });
    return true;
  };
  const zoomByStep = (direction, point = null) => {
    if (!displayedDimensions) return false;
    const size = getViewportSize();
    if (!hasViewportSize(size)) return false;
    const { fitScale } = getZoomBounds({
      imageWidth: displayedDimensions.width,
      imageHeight: displayedDimensions.height,
      viewportWidth: size.width,
      viewportHeight: size.height,
    });
    const nextScale = getZoomStep({
      scale: viewport.scale,
      fitScale,
      direction,
    });
    return setZoom(
      nextScale,
      point,
      shouldSetFitIntentOnZoomStep({
        nextScale,
        fitScale,
        direction,
      }),
    );
  };
  const fit = () => {
    if (!displayedDimensions) return false;
    const size = getViewportSize();
    if (!hasViewportSize(size)) return false;
    const { fitScale } = getZoomBounds({
      imageWidth: displayedDimensions.width,
      imageHeight: displayedDimensions.height,
      viewportWidth: size.width,
      viewportHeight: size.height,
    });
    return setZoom(fitScale, null, true);
  };
  const oneToOne = (point = null) =>
    originalReady && displayedDimensions ? setZoom(1, point, false) : false;
  const toggleZoom = (point = null) =>
    originalReady && displayedDimensions
      ? viewport.isFit
        ? oneToOne(point)
        : fit()
      : false;
  const pan = (deltaX, deltaY) => {
    if (
      !displayedDimensions ||
      (viewport.maxPanX <= 0 && viewport.maxPanY <= 0)
    ) {
      return false;
    }
    applyViewport(
      {
        ...viewport,
        panX: viewport.panX + deltaX,
        panY: viewport.panY + deltaY,
        isFit: false,
      },
      { remember: true },
    );
    return true;
  };
  const pointFromEvent = (event) => {
    const rect = mediaViewportEl.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  for (const [button, callback] of [
    [zoomOutBtnEl, () => zoomByStep(-1)],
    [zoomInBtnEl, () => zoomByStep(1)],
    [zoomFitBtnEl, fit],
    [zoomOneToOneBtnEl, oneToOne],
  ]) {
    button.addEventListener('click', () => {
      callback();
    });
  }
  stageEl.addEventListener(
    'wheel',
    (event) => {
      if (!displayedDimensions || event.target.closest('button')) return;
      event.preventDefault();
      zoomByStep(event.deltaY < 0 ? 1 : -1, pointFromEvent(event));
    },
    { passive: false },
  );
  stageEl.addEventListener('dblclick', (event) => {
    if (!displayedDimensions || event.target.closest('button')) return;
    event.preventDefault();
    toggleZoom(pointFromEvent(event));
  });
  stageEl.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.target !== currentMediaEl) return;
    if (viewport.maxPanX <= 0 && viewport.maxPanY <= 0) return;
    drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    stageEl.setPointerCapture(event.pointerId);
    stageEl.classList.add('is-dragging');
    event.preventDefault();
  });
  stageEl.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    pan(event.clientX - drag.x, event.clientY - drag.y);
    drag.x = event.clientX;
    drag.y = event.clientY;
    event.preventDefault();
  });
  const stopDrag = (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (stageEl.hasPointerCapture(event.pointerId)) {
      stageEl.releasePointerCapture(event.pointerId);
    }
    drag = null;
    stageEl.classList.remove('is-dragging');
  };
  stageEl.addEventListener('pointerup', stopDrag);
  stageEl.addEventListener('pointercancel', stopDrag);
  const observer = new ResizeObserver(() => {
    if (!displayedDimensions) return;
    const size = getViewportSize();
    if (!hasViewportSize(size)) return;
    applyViewport(
      restoreViewportFromNormalizedCenter({
        ...viewportIntent,
        nextImageWidth: displayedDimensions.width,
        nextImageHeight: displayedDimensions.height,
        viewportWidth: size.width,
        viewportHeight: size.height,
      }),
      { remember: false },
    );
  });
  observer.observe(mediaViewportEl);

  return {
    show: ({ dimensions, isOriginal }) => {
      if (!hasDimensions(dimensions)) return false;
      displayedDimensions = {
        width: dimensions.width,
        height: dimensions.height,
      };
      originalReady = Boolean(isOriginal);
      const size = getViewportSize();
      if (!hasViewportSize(size)) return true;
      applyViewport(
        restoreViewportFromNormalizedCenter({
          ...viewportIntent,
          nextImageWidth: displayedDimensions.width,
          nextImageHeight: displayedDimensions.height,
          viewportWidth: size.width,
          viewportHeight: size.height,
        }),
        { remember: false },
      );
      return true;
    },
    setMediaElement: (nextMediaEl) => {
      if (nextMediaEl) currentMediaEl = nextMediaEl;
    },
    clear: ({ remember = false } = {}) => {
      if (remember && originalReady) rememberViewportIntent();
      displayedDimensions = null;
      originalReady = false;
      hide();
    },
    showLoading: () => {
      controlsEl.hidden = true;
      originalLoadingEl.hidden = false;
      originalLoadingEl.textContent = ORIGINAL_LOADING_MESSAGE;
      stageEl.classList.remove('is-pannable', 'is-dragging');
    },
    reset: () => {
      displayedDimensions = null;
      originalReady = false;
      viewport = { scale: 1, panX: 0, panY: 0, isFit: true };
      viewportIntent = {
        scale: 1,
        isFit: true,
        normalizedCenter: { x: 0.5, y: 0.5 },
      };
      hide();
    },
    toggleZoom,
    zoomIn: () => zoomByStep(1),
    zoomOut: () => zoomByStep(-1),
    panLeft: () => pan(48, 0),
    panRight: () => pan(-48, 0),
    panUp: () => pan(0, 48),
    panDown: () => pan(0, -48),
  };
}
