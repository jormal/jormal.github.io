import { TASK_KINDS } from '../core/queue.js';
import { canvasLimitError, createThumbnailBlob } from './thumbnail-utils.js';

let libheifModule = null;
let decoderLoadError = null;

async function loadDecoder() {
  if (libheifModule) return libheifModule;
  if (decoderLoadError) throw decoderLoadError;
  try {
    const { default: createLibheif } = await import(
      new URL(
        '../vendor/libheif/libheif-wasm/libheif-bundle.mjs',
        import.meta.url,
      )
    );
    libheifModule = createLibheif();
    return libheifModule;
  } catch (error) {
    decoderLoadError =
      error instanceof Error
        ? error
        : new Error('HEIC decoder could not be loaded.');
    throw decoderLoadError;
  }
}

async function displayHeifImage(image) {
  const width = image.get_width();
  const height = image.get_height();
  if (!width || !height) throw new Error('HEIC image has empty dimensions.');
  const data = new Uint8ClampedArray(width * height * 4);
  const target = await new Promise((resolve) =>
    image.display({ data, width, height }, resolve),
  );
  if (!target) throw new Error('HEIC pixels could not be decoded.');
  return { width, height, data };
}

function releaseDecoder(module, decoder) {
  try {
    if (decoder?.decoder && typeof module?.heif_context_free === 'function') {
      module.heif_context_free(decoder.decoder);
    }
  } catch {
    // The decoder context is already released by some libheif-js builds.
  }
}

async function decodeHeic(file) {
  const module = await loadDecoder();
  const decoder = new module.HeifDecoder();
  let images = [];
  try {
    images = decoder.decode(new Uint8Array(await file.arrayBuffer()));
    const image =
      images.find((candidate) => candidate.is_primary?.()) ?? images[0];
    if (!image) throw new Error('HEIC file has no decodable image.');
    return await displayHeifImage(image);
  } finally {
    for (const image of images) image.free();
    releaseDecoder(module, decoder);
  }
}

async function createBitmap(decoded) {
  try {
    return await createImageBitmap(
      new ImageData(decoded.data, decoded.width, decoded.height),
    );
  } catch (error) {
    throw canvasLimitError(error, 'HEIC bitmap could not be created.');
  }
}

async function decodeTask(file, kind) {
  const decoded = await decodeHeic(file);
  const bitmap = await createBitmap(decoded);
  if (kind === TASK_KINDS.THUMB) {
    try {
      return {
        blob: await createThumbnailBlob(bitmap),
        width: decoded.width,
        height: decoded.height,
        usedWasm: true,
      };
    } finally {
      bitmap.close();
    }
  }
  return {
    bitmap,
    width: decoded.width,
    height: decoded.height,
    usedWasm: true,
  };
}

self.onmessage = async (event) => {
  const { id, file, kind } = event?.data ?? {};
  if (id === undefined) return;
  const startedAt = performance.now();
  try {
    const result = await decodeTask(file, kind);
    self.postMessage(
      { id, ok: true, ...result, durationMs: performance.now() - startedAt },
      result.bitmap ? [result.bitmap] : [],
    );
  } catch (error) {
    self.postMessage({
      id,
      ok: false,
      code:
        decoderLoadError && error === decoderLoadError
          ? 'decoder-load'
          : (error?.code ?? 'decode'),
      reason: error instanceof Error ? error.message : 'Photo decoding failed.',
      usedWasm: true,
      durationMs: performance.now() - startedAt,
    });
  }
};
