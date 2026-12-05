import api from './api';

// Hydrate the complete session for the local table and its filtered exports.
export async function loadCandidates(sessionId, signal) {
  const rows = [];
  let page = 1;
  let pages;
  do {
    const result = await api.get('/candidates/session/' + sessionId, {
      params: { page, limit: 100 }, signal,
    });
    pages = result.pages;
    rows.push(...result.candidates.map(candidate => ({ ...candidate, id: candidate._id })));
    page++;
  } while (page <= pages);
  return rows;
}
