import {
  THUMBNAIL_JPEG_QUALITY,
  THUMBNAIL_MAX_EDGE,
  computeThumbnailDimensions,
} from '../core/thumbnails.js';

async function resizeBitmapWithFallback(sourceBitmap, resizeOption) {
  try {
    return await createImageBitmap(sourceBitmap, {
      ...resizeOption,
      resizeQuality: 'high',
    });
  } catch {
    // R10: retry without resizeQuality if the browser rejects the option.
    try {
      return await createImageBitmap(sourceBitmap, resizeOption);
    } catch {
      return null;
    }
  }
}

async function generateThumbnailBlob(file) {
  if (!(file instanceof Blob)) {
    throw new TypeError('Invalid file input for thumbnail generation.');
  }

  let sourceBitmap = null;
  let resizedBitmap = null;

  try {
    sourceBitmap = await createImageBitmap(file, {
      imageOrientation: 'from-image',
    });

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
      if (resizedBitmap) {
        drawSource = resizedBitmap;
      }
    }

    const canvasWidth =
      drawSource === resizedBitmap ? resizedBitmap.width : target.width;
    const canvasHeight =
      drawSource === resizedBitmap ? resizedBitmap.height : target.height;

    const canvas = new OffscreenCanvas(canvasWidth, canvasHeight);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not create OffscreenCanvas 2D context.');
    }

    if (drawSource !== resizedBitmap) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
    }
    ctx.drawImage(drawSource, 0, 0, canvasWidth, canvasHeight);

    return {
      blob: await canvas.convertToBlob({
        type: 'image/jpeg',
        quality: THUMBNAIL_JPEG_QUALITY,
      }),
      width: sourceBitmap.width,
      height: sourceBitmap.height,
    };
  } finally {
    resizedBitmap?.close();
    sourceBitmap?.close();
  }
}

self.onmessage = async (event) => {
  const data = event?.data;
  const id = data?.id;
  if (id === undefined) return;

  try {
    const result = await generateThumbnailBlob(data.file);
    self.postMessage({ id, ok: true, ...result });
  } catch (error) {
    const reason =
      error instanceof Error && error.message
        ? error.message
        : 'Thumbnail generation failed.';
    self.postMessage({ id, ok: false, reason });
  }
};
