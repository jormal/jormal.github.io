import { createThumbnailBlob } from './thumbnail-utils.js';

async function generateThumbnail(file, isHeicFile) {
  if (!(file instanceof Blob)) {
    throw new TypeError('Invalid file input for thumbnail generation.');
  }

  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (error) {
    if (isHeicFile) return { fallback: true };
    throw error;
  }
  try {
    return {
      blob: await createThumbnailBlob(bitmap),
      width: bitmap.width,
      height: bitmap.height,
      usedWasm: false,
    };
  } finally {
    bitmap.close();
  }
}

self.onmessage = async (event) => {
  const { id, file, isHeicFile } = event?.data ?? {};
  if (id === undefined) return;

  try {
    const result = await generateThumbnail(file, isHeicFile);
    if (result.fallback) {
      self.postMessage({ id, fallback: true });
      return;
    }
    self.postMessage({ id, ok: true, ...result });
  } catch (error) {
    self.postMessage({
      id,
      ok: false,
      code: error?.code ?? 'decode',
      reason:
        error instanceof Error ? error.message : 'Thumbnail generation failed.',
    });
  }
};
