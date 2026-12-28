export const DEFAULT_RATING_HISTORY_LIMIT = 100;

function normalizeRating(value) {
  return Number.isInteger(value) && value >= 1 && value <= 5 ? value : null;
}

function normalizeLimit(value) {
  return Number.isInteger(value) && value > 0
    ? value
    : DEFAULT_RATING_HISTORY_LIMIT;
}

function copyChange(change) {
  return {
    relPath: change.relPath,
    previousRating: normalizeRating(change.previousRating),
    nextRating: normalizeRating(change.nextRating),
  };
}

export function createRatingHistory({
  limit = DEFAULT_RATING_HISTORY_LIMIT,
} = {}) {
  return { limit: normalizeLimit(limit), undo: [], redo: [] };
}

export function pushRatingChange(history, change) {
  if (!history || !change || typeof change.relPath !== 'string') return history;
  const item = copyChange(change);
  if (!item.relPath || item.previousRating === item.nextRating) return history;

  const undo = [...(history.undo ?? []), item].slice(
    -normalizeLimit(history.limit),
  );
  return { limit: normalizeLimit(history.limit), undo, redo: [] };
}

export function undoRatingChange(history) {
  const undo = Array.isArray(history?.undo) ? history.undo : [];
  if (undo.length === 0) return { history, change: null, rating: null };

  const change = copyChange(undo[undo.length - 1]);
  return {
    history: {
      limit: normalizeLimit(history.limit),
      undo: undo.slice(0, -1),
      redo: [...(history.redo ?? []), change].slice(
        -normalizeLimit(history.limit),
      ),
    },
    change,
    rating: change.previousRating,
  };
}

export function redoRatingChange(history) {
  const redo = Array.isArray(history?.redo) ? history.redo : [];
  if (redo.length === 0) return { history, change: null, rating: null };

  const change = copyChange(redo[redo.length - 1]);
  return {
    history: {
      limit: normalizeLimit(history.limit),
      undo: [...(history.undo ?? []), change].slice(
        -normalizeLimit(history.limit),
      ),
      redo: redo.slice(0, -1),
    },
    change,
    rating: change.nextRating,
  };
}
