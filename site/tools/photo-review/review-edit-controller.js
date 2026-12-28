export function createReviewEditController({
  session,
  getPhotoByPath,
  onNoteCommitted,
  applyEditStatus,
}) {
  const commitNote = (relPath, note) => {
    if (session.isReadOnly()) return;
    const photo = getPhotoByPath(relPath);
    if (!photo) return;
    const result = session.updateNote(photo, note);
    onNoteCommitted?.(photo.relPath);
    applyEditStatus?.(result);
  };

  return { commitNote };
}
