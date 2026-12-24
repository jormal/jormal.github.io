import {
  THUMBNAIL_JPEG_QUALITY,
  THUMBNAIL_MAX_EDGE,
  computeThumbnailDimensions,
} from '../core/thumbnails.js';

export function canvasLimitError(
  error,
  message = 'Thumbnail canvas could not be created.',
) {
  if (error && typeof error === 'object' && !error.code) {
    error.code = 'canvas-limit';
  }
  return error instanceof Error ? error : new Error(message);
}

async function resizeBitmapWithFallback(sourceBitmap, resizeOption) {
  try {
    return await createImageBitmap(sourceBitmap, {
      ...resizeOption,
      resizeQuality: 'high',
    });
  } catch {
    try {
      return await createImageBitmap(sourceBitmap, resizeOption);
    } catch {
      return null;
    }
  }
}

export async function createThumbnailBlob(sourceBitmap) {
  let resizedBitmap = null;
  try {
    const target = computeThumbnailDimensions(
      sourceBitmap.width,
      sourceBitmap.height,
      THUMBNAIL_MAX_EDGE,
    );
    if (target.width <= 0 || target.height <= 0) {
      throw new Error('Image has empty dimensions.');
    }

    let drawSource = sourceBitmap;
    if (target.resized) {
      const resizeOption =
        sourceBitmap.width >= sourceBitmap.height
          ? { resizeWidth: target.width }
          : { resizeHeight: target.height };
      resizedBitmap = await resizeBitmapWithFallback(
        sourceBitmap,
        resizeOption,
      );
      if (resizedBitmap) drawSource = resizedBitmap;
    }

    const width =
      drawSource === resizedBitmap ? resizedBitmap.width : target.width;
    const height =
      drawSource === resizedBitmap ? resizedBitmap.height : target.height;
    try {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d');
      if (!context)
        throw new Error('Could not create OffscreenCanvas 2D context.');
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(drawSource, 0, 0, width, height);
      return await canvas.convertToBlob({
        type: 'image/jpeg',
        quality: THUMBNAIL_JPEG_QUALITY,
      });
    } catch (error) {
      throw canvasLimitError(error);
    }
  } finally {
    resizedBitmap?.close();
  }
}
