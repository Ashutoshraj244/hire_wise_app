import api from './api';

// Hydrate the complete session for the local table and its filtered exports.
export async function loadCandidates(sessionId, signal, view = 'table', filters = {}, retries = 2) {
  const rows = [];
  let page = 1;
  let pages, revision;
  do {
    const result = await api.get('/candidates/session/' + sessionId, {
      params: { ...filters, page, limit: 100, view }, signal,
    });
    if (page > 1 && result.revision !== revision) {
      if (retries) return loadCandidates(sessionId,signal,view,filters,retries - 1);
      throw new Error('Candidates changed during loading. Refresh to load a consistent list.');
    }
    revision = result.revision;
    pages = result.pages;
    rows.push(...result.candidates.map(candidate => ({ ...candidate, id: candidate._id })));
    page++;
  } while (page <= pages);
  return rows;
}
