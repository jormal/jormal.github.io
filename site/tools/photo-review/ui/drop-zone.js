export function bindDropZone({ dropZoneEl, onDrop }) {
  // Prevent accidental browser file navigation on drops across all screens.
  const preventWindowDrop = (event) => {
    event.preventDefault();
  };

  let dragDepth = 0;

  const handleDragEnter = (event) => {
    event.preventDefault();
    dragDepth += 1;
    dropZoneEl.classList.add('is-dragover');
  };

  const handleDragOver = (event) => {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
  };

  const handleDragLeave = () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      dropZoneEl.classList.remove('is-dragover');
    }
  };

  const handleDrop = (event) => {
    event.preventDefault();
    dragDepth = 0;
    dropZoneEl.classList.remove('is-dragover');
    onDrop?.(event.dataTransfer);
  };

  window.addEventListener('dragover', preventWindowDrop);
  window.addEventListener('drop', preventWindowDrop);
  dropZoneEl.addEventListener('dragenter', handleDragEnter);
  dropZoneEl.addEventListener('dragover', handleDragOver);
  dropZoneEl.addEventListener('dragleave', handleDragLeave);
  dropZoneEl.addEventListener('drop', handleDrop);
}
