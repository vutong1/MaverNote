/**
 * Share `scope` stored with each row. Legacy clients sent "table" for project task-list shares.
 * Reads normalize to "project" / "document" (and other explicit values) consistently.
 *
 * @param {unknown} scope - raw scope from client or tool args
 * @param {{ hasDocument?: boolean }} [opts] - true when share targets a doc (doc_id set)
 * @returns {string}
 */
function normalizeShareScope(scope, opts = {}) {
  const hasDocument = Boolean(opts.hasDocument);
  if (scope != null && String(scope).trim() !== '') {
    const s = String(scope).trim();
    if (s.toLowerCase() === 'table') return 'project';
    return s;
  }
  if (hasDocument) return 'document';
  return 'project';
}

module.exports = { normalizeShareScope };
