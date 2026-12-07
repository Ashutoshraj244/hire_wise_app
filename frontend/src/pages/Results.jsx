import { loadCandidates } from '../lib/candidates';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useNavigate, useLocation, useParams, Navigate } from 'react-router-dom';
import {
  Search, Download, SlidersHorizontal, Star,
  ChevronUp, ChevronDown, ChevronsUpDown, X, AlertTriangle,
  UserPlus, Edit3, Plus, Loader2, CheckCircle2, Sliders, Sparkles
} from 'lucide-react';
import Papa from 'papaparse';
import Modal from '../components/ui/Modal';
import AppShell, { PageHeader } from '../components/layout/AppShell';
import { Button, Badge, ScoreBadge, ScoreBar, EmptyState, Card, Input } from '../components/ui';
import CandidateDrawer from '../components/screening/CandidateDrawer';
import { useAuth } from '../lib/auth';
import api from '../lib/api';

const PAGE_SIZE = 10;

function useDebounce(value, delay) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

function SortIcon({ col, sort }) {
  if (sort.col !== col) return <ChevronsUpDown size={11} color="var(--text-3)" />;
  return sort.dir === 'asc'
    ? <ChevronUp size={11} color="var(--text)" />
    : <ChevronDown size={11} color="var(--text)" />;
}

function StatusBadge({ status, shortlisted }) {
  if (shortlisted) return <Badge color="green">Shortlisted</Badge>;
  if (status === 'rejected') return <Badge color="red">Rejected</Badge>;
  return <Badge>Reviewing</Badge>;
}

export default function Results() {
  const { activeSessionId } = useAuth();
  const { sessionId } = useParams();
  if (!sessionId && activeSessionId) return <Navigate replace to={'/results/' + activeSessionId} />;
  return <SessionResults key={sessionId} activeSessionId={sessionId} />;
}
function SessionResults({ activeSessionId }) {
  const navigate = useNavigate();
  const location = useLocation();
  const {refreshSessions} = useAuth();

  const [counts,setCounts] = useState({total:0,sessionTotal:0,shortlistedCount:0});
  const [revision,setRevision] = useState(0);
  const [candidates, setCandidates] = useState([]);

  // Add Candidate Modal States
  const [showAddModal, setShowAddModal] = useState(false);
  const [candName, setCandName] = useState('');
  const [candEmail, setCandEmail] = useState('');
  const [candPhone, setCandPhone] = useState('');
  const [candExp, setCandExp] = useState('');
  const [candEdu, setCandEdu] = useState('');
  const [candSkills, setCandSkills] = useState('');
  const [candCollege, setCandCollege] = useState('');
  const [candCompany, setCandCompany] = useState('');
  const [candRole, setCandRole] = useState('');
  const creationKey = useRef(null);
  const [candSaving, setCandSaving] = useState(false);
  const [attachedResumeId, setAttachedResumeId] = useState(null);
  const [attachedResumeName, setAttachedResumeName] = useState('');
  const [parsingFile, setParsingFile] = useState(false);

  // Update JD Modal States
  const [showJdModal, setShowJdModal] = useState(false);
  const [jdContent, setJdContent] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [jdLoading, setJdLoading] = useState(false);
  const [jdSaving, setJdSaving] = useState(false);

  // Weights Modal State
  const [showWeightsModal, setShowWeightsModal] = useState(false);
  const [weightsLoading, setWeightsLoading] = useState(false);
  const [weightsSaving, setWeightsSaving] = useState(false);
  const [weights, setWeights] = useState({ skills: 50, experience: 25, education: 15, keyword: 10 });

  function handleWeightChange(key, value) {
    const newVal = parseInt(value, 10);
    const difference = newVal - weights[key];
    const keysToAdjust = Object.keys(weights).filter(k => k !== key);
    const currentSumOfOthers = keysToAdjust.reduce((sum, k) => sum + weights[k], 0);

    let updatedWeights = { ...weights, [key]: newVal };

    if (currentSumOfOthers > 0) {
      keysToAdjust.forEach(k => {
        const proportion = weights[k] / currentSumOfOthers;
        const adjustment = difference * proportion;
        updatedWeights[k] = Math.max(0, Math.round(weights[k] - adjustment));
      });
    } else {
      const equalShare = difference / 3;
      keysToAdjust.forEach(k => {
        updatedWeights[k] = Math.max(0, Math.round(weights[k] - equalShare));
      });
    }

    let totalSum = Object.values(updatedWeights).reduce((sum, val) => sum + val, 0);
    let errorDiff = 100 - totalSum;

    if (errorDiff !== 0) {
      const targetAdjustKey = keysToAdjust.find(k => updatedWeights[k] + errorDiff >= 0) || key;
      updatedWeights[targetAdjustKey] += errorDiff;
    }

    setWeights(updatedWeights);
  }

  async function handleOpenWeightsModal() {
    setShowWeightsModal(true);
    setWeightsLoading(true);
    try {
      const session = await api.get(`/screening/${activeSessionId}`);
      if (session) {
        if (session.weights) setWeights(session.weights);
        if (session.jobId) setJdContent(session.jobId.description || '');
      }
    } catch (err) {
      console.error(err);
      alert('Failed to fetch session weights.');
    } finally {
      setWeightsLoading(false);
    }
  }

  async function handleSaveWeights(e) {
    e.preventDefault();
    setWeightsSaving(true);
    try {
      await api.post(`/screening/${activeSessionId}/run`, {weights});
      refreshSessions();
      setRevision(n=>n+1);

      setShowWeightsModal(false);
    } catch (err) {
      console.error(err);
      alert(err.message || 'Failed to update weights and re-score candidates.');
    } finally {
      setWeightsSaving(false);
    }
  }

  async function handleAttachResume(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setParsingFile(true);
    try {
      const formData = new FormData();
      formData.append('sessionId', activeSessionId);
      formData.append('file', file);

      const res = await api.post('/resumes/parse-and-upload', formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });

      if (res && res.success) {
        setAttachedResumeId(res.resumeId);
        setAttachedResumeName(file.name);

        const info = res.parsed;
        setCandName(info.name ?? '');
        setCandEmail(info.email ?? '');
        setCandPhone(info.phone ?? '');
        setCandExp(info.experience ?? '');
        setCandEdu(info.education ?? '');
        setCandCollege(info.college ?? '');
        setCandCompany(info.recentCompany ?? '');
        setCandRole(info.recentRole ?? '');
        setCandSkills((info.skills || []).join(', '));
      }
    } catch (err) {
      console.error(err);
      alert('Failed to parse and upload resume on server.');
    } finally {
      setParsingFile(false);
      e.target.value = '';
    }
  }

  function clearCandidateForm() {
      creationKey.current = null;
      // Reset
      setCandName('');
      setCandEmail('');
      setCandPhone('');
      setCandExp('');
      setCandEdu('');
      setCandSkills('');
      setCandCollege('');
      setCandCompany('');
      setCandRole('');
      setAttachedResumeId(null);
      setAttachedResumeName('');
  }
  function cancelCandidate() {
    clearCandidateForm();
    setShowAddModal(false);
  }
  async function handleAddCandidate(e) {
    e.preventDefault();
    if (!candName.trim()) return;
    setCandSaving(true);
    try {
      const payload = {
        sessionId: activeSessionId,
        resumeId: attachedResumeId || undefined,
        name: candName.trim(),
        email: candEmail.trim() || undefined,
        phone: candPhone.trim() || undefined,
        skills: candSkills.trim(),
        experience: candExp === '' ? null : Number(candExp),
        education: candEdu.trim(),
        college: candCollege.trim() || undefined,
        recentCompany: candCompany.trim() || undefined,
        recentRole: candRole.trim() || undefined,
      };

      const fingerprint = JSON.stringify(payload);
      if (creationKey.current?.fingerprint !== fingerprint) creationKey.current = {fingerprint,key:crypto.randomUUID()};
      await api.post('/candidates', {...payload,clientKey:creationKey.current.key});
      refreshSessions();
      
      clearCandidateForm();
      setShowAddModal(false);
      setRevision(n=>n+1);
    } catch (err) {
      console.error(err);
      alert('Failed to manually inject candidate on server.');
    } finally {
      setCandSaving(false);
    }
  }

  async function handleOpenJdModal() {
    setShowJdModal(true);
    setJdLoading(true);
    try {
      const session = await api.get(`/screening/${activeSessionId}`);
      if (session && session.jobId) {
        setJdContent(session.jobId.description || '');
        setJobTitle(session.jobId.title || '');
      }
    } catch (err) {
      console.error(err);
      alert('Failed to fetch current job details from server.');
    } finally {
      setJdLoading(false);
    }
  }

  async function handleUpdateJd(e) {
    e.preventDefault();
    if (!jdContent.trim()) return;
    setJdSaving(true);
    try {
      await api.post(`/screening/${activeSessionId}/run`, {
        jobChanges:{title:jobTitle.trim(), description:jdContent.trim()}
      });
      refreshSessions();
      setRevision(n=>n+1);

      setShowJdModal(false);
    } catch (err) {
      console.error(err);
      alert(err.message || 'Failed to update JD and re-score candidates on server.');
    } finally {
      setJdSaving(false);
    }
  }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all'); // all | shortlisted | reviewing | rejected
  const [sort, setSort] = useState({ col: 'score', dir: 'desc' });
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState(null);
  const [detail,setDetail] = useState(null);
  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    api.get('/candidates/'+selectedId,{signal:controller.signal})
      .then(row => { if (!controller.signal.aborted) setDetail(row); })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  },[selectedId]);
  const selected = selectedId ? candidates.find((c) => c.id === selectedId) || null : null;
  const [showFilterBar, setShowFilterBar] = useState(false);
  const [minScore, setMinScore] = useState(0);

  const debouncedSearch = useDebounce(search, 200);

  const filters = useMemo(() => ({filter, minScore, sortBy:sort.col, order:sort.dir, search:debouncedSearch.trim()}),
    [filter,minScore,sort,debouncedSearch]);
  useEffect(() => {
    if (!activeSessionId) {
      setError('No active screening session selected. Go to Dashboard or Screen Resumes page.');
      setCandidates([]);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.get('/candidates/session/'+activeSessionId,{signal:controller.signal,params:{...filters,page,limit:PAGE_SIZE,view:'table'}})
      .then(result => {
        if (controller.signal.aborted) return;
        setCounts({total:result.total,sessionTotal:result.sessionTotal,shortlistedCount:result.shortlistedCount});
        setCandidates(result.candidates.map(c=>({...c,id:c._id})));
        if (page > Math.max(1,result.pages)) setPage(Math.max(1,result.pages));
      })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [activeSessionId, location.state, filters, page, revision]);

  function toggleSort(col) {
    setSort((prev) =>
      prev.col === col
        ? { col, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { col, dir: 'desc' }
    );
    setPage(1);
  }

  const totalPages = Math.ceil(counts.total/PAGE_SIZE);
  const pageRows = candidates;

  function toggleShortlist(id) {
    async function patchShortlist() {
      try {
        const res = await api.patch(`/candidates/${id}/status`, { status: candidates.find(c=>c.id===id)?.shortlisted ? "reviewing" : "shortlisted" });
        refreshSessions();
        setRevision(n=>n+1);
        setCandidates((prev) => {
          const updated = prev.map((c) => c.id === id ? { ...c, shortlisted: res.shortlisted, status: res.status } : c);
          return updated;
        });
      } catch (err) {
        console.error(err);
        alert('Failed to update shortlist status on server.');
      }
    }
    patchShortlist();
  }

  function rejectCandidate(id) {
    const candidate = candidates.find((c) => c.id === id);
    if (!candidate) return;
    const newStatus = candidate.status === 'rejected' ? 'reviewing' : 'rejected';
    async function patchStatus() {
      try {
        const res = await api.patch(`/candidates/${id}/status`, { status: newStatus });
        refreshSessions();
        setRevision(n=>n+1);
        setCandidates((prev) => {
          const updated = prev.map((c) => c.id === id ? { ...c, status: res.status, shortlisted: res.shortlisted } : c);
          return updated;
        });
      } catch (err) {
        console.error(err);
        alert('Failed to update status on server.');
      }
    }
    patchStatus();
  }

  function saveNote(id, note) {
    async function patchNote() {
      try {
        const res = await api.patch(`/candidates/${id}/notes`, { notes: note });
        setCandidates((prev) => {
          const updated = prev.map((c) => c.id === id ? { ...c, notes: res.notes } : c);
          return updated;
        });
      } catch (err) {
        console.error(err);
        alert('Failed to save note on server.');
        return false;
      }
    }
    return patchNote();
  }
  function openDrawer(candidate) {
    setSelectedId(candidate.id);
  }

  async function exportCSV() {
    const rows = await buildExportRows();
    if (!rows.length) return;
    const csv = Papa.unparse(rows, { escapeFormulae: /^(?:\s*[=+@-]|[\t\r])/ });
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `candidates-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function exportExcel() {
    const rows = await buildExportRows();
    if (!rows.length) return;
    try {
      const { default: writeExcel } = await import('write-excel-file/browser');
      const data = [Object.keys(rows[0]), ...rows.map(row => Object.values(row))]
        .map(row => row.map(value => ({ type: typeof value === 'number' ? Number : String, value })));
      await writeExcel(data).toFile('candidates.xlsx');
    } catch (err) { setError('Excel export failed: ' + err.message); }
  }
  async function buildExportRows() {
    let rows;
    try { rows = await loadCandidates(activeSessionId,undefined,'table',filters); }
    catch (err) { setError(err.message); return []; }
    return rows.map((c, i) => ({
      Rank: c.rank ?? i + 1,
      Name: c.name,
      Email: c.email || '',
      Score: c.scoreBreakdown?.total ?? c.score ?? '',
      Experience: c.experience != null ? `${c.experience}y` : '',
      Education: c.education || '',
      Skills: (c.skills || []).join('; '),
      'Missing Skills': (c.missingSkills || []).join('; '),
      Shortlisted: c.shortlisted ? 'Yes' : 'No',
      Status: c.status || 'reviewing',
      Notes: c.notes || '',
    }));
  }

  const {shortlistedCount,sessionTotal} = counts;

  const COL_HEADER = (label, col, style = {}) => (
    <th
      key={col}
      aria-sort={sort.col === col ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
      style={{
        padding: '8px 10px',
        cursor: 'pointer',
        userSelect: 'none',
        whiteSpace: 'nowrap',
        ...style,
      }}
    >
      <button onClick={() => toggleSort(col)}>
        {label}
        <SortIcon col={col} sort={sort} />
      </button>
    </th>
  );

  return (
    <AppShell>
      <PageHeader
        title="Candidates"
        subtitle={`${sessionTotal} total · ${shortlistedCount} shortlisted`}
        actions={
          <>
            {activeSessionId && (
              <>
                <Button variant="secondary" size="sm" onClick={() => setShowAddModal(true)} style={{ gap: 4 }}>
                  <UserPlus size={12} />
                  Add Candidate
                </Button>
                <Button variant="secondary" size="sm" onClick={handleOpenJdModal} style={{ gap: 4 }}>
                  <Edit3 size={12} />
                  Update JD
                </Button>
                <Button variant="secondary" size="sm" onClick={handleOpenWeightsModal} style={{ gap: 4 }}>
                  <SlidersHorizontal size={12} />
                  Calibrate Scoring
                </Button>
              </>
            )}
            <Button variant="secondary" size="sm" onClick={exportCSV}>
              <Download size={12} />
              CSV
            </Button>
            <Button variant="secondary" size="sm" onClick={exportExcel}>
              <Download size={12} />
              Excel
            </Button>
            <Button size="sm" onClick={() => navigate('/upload')}>
              + New screening
            </Button>
          </>
        }
      />

      <div style={{ padding: '16px 24px', animation: 'fadeIn 0.2s ease-out' }}>
        {error && (
          <div
            style={{
              padding: '10px 14px',
              background: 'var(--red-bg)',
              border: '1px solid #fecaca',
              borderRadius: 6,
              fontSize: 12,
              color: 'var(--red)',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              marginBottom: 16,
            }}
          >
            <AlertTriangle size={14} />
            <span>{error}</span>
          </div>
        )}
        {/* Filter bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          {/* Tabs */}
          <div style={{ display: 'flex', gap: 2, background: 'var(--bg-subtle)', padding: 3, borderRadius: 5, border: '1px solid var(--border)' }}>
            {[
              { key: 'all', label: `All (${sessionTotal})` },
              { key: 'shortlisted', label: `Shortlisted (${shortlistedCount})` },
              { key: 'reviewing', label: 'Reviewing' },
              { key: 'rejected', label: 'Rejected' },
            ].map(({ key, label }) => (
              <button
                key={key}
                onClick={() => { setFilter(key); setPage(1); }}
                style={{
                  padding: '4px 10px',
                  fontSize: 12,
                  border: 'none',
                  borderRadius: 3,
                  cursor: 'pointer',
                  fontFamily: 'var(--font-sans)',
                  background: filter === key ? 'var(--bg-panel)' : 'transparent',
                  color: filter === key ? 'var(--text)' : 'var(--text-2)',
                  fontWeight: filter === key ? 600 : 400,
                  boxShadow: filter === key ? 'var(--shadow-sm)' : 'none',
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {/* Search */}
            <div style={{ position: 'relative' }}>
              <Search size={12} color="var(--text-3)" style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)' }} />
              <input
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Search name, email, skill..."
                style={{
                  paddingLeft: 26,
                  paddingRight: 8,
                  paddingTop: 6,
                  paddingBottom: 6,
                  border: '1px solid var(--border-strong)',
                  borderRadius: 4,
                  fontSize: 12,
                  width: 220,
                  outline: 'none',
                  background: 'var(--bg-panel)',
                  color: 'var(--text)',
                }}
              />
              {search && (
                <button
                  onClick={() => setSearch('')}
                  style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)', padding: 0 }}
                >
                  <X size={11} />
                </button>
              )}
            </div>

            {/* Filters toggle */}
            <button
              onClick={() => setShowFilterBar(!showFilterBar)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                padding: '5px 10px',
                border: `1px solid ${showFilterBar ? 'var(--accent)' : 'var(--border-strong)'}`,
                borderRadius: 4,
                background: showFilterBar ? 'var(--accent-light)' : 'var(--bg-panel)',
                color: showFilterBar ? 'var(--accent)' : 'var(--text-2)',
                fontSize: 12,
                cursor: 'pointer',
                fontFamily: 'var(--font-sans)',
              }}
            >
              <SlidersHorizontal size={12} />
              Filter
            </button>
          </div>
        </div>

        {/* Extended filter bar */}
        {showFilterBar && (
          <div style={{ marginBottom: 12, padding: '10px 14px', background: 'var(--bg-panel)', border: '1px solid var(--border)', borderRadius: 5, display: 'flex', gap: 20, alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label style={{ fontSize: 11, color: 'var(--text-2)', fontWeight: 500 }}>Min score</label>
              <input
                type="range"
                min={0}
                max={90}
                step={5}
                value={minScore}
                onChange={(e) => { setMinScore(Number(e.target.value)); setPage(1); }}
                style={{ width: 100 }}
              />
              <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--text-2)', minWidth: 24 }}>{minScore}+</span>
            </div>
            {minScore > 0 && (
              <button onClick={() => setMinScore(0)} style={{ fontSize: 11, color: 'var(--red)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
                Clear
              </button>
            )}
          </div>
        )}

        {/* Table */}
        <Card style={{ overflow: 'hidden' }}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ minWidth: 860 }}>
              <thead>
                <tr style={{ background: 'var(--bg-subtle)', borderBottom: '1px solid var(--border)' }}>
                  <th style={{ padding: '8px 10px', width: 36 }}>#</th>
                  {COL_HEADER('Candidate', 'name')}
                  {COL_HEADER('Score', 'score', { width: 130 })}
                  {COL_HEADER('Exp', 'experience', { width: 60 })}
                  {COL_HEADER('Education', 'education', { width: 110 })}
                  <th style={{ padding: '8px 10px' }}>Skills</th>
                  <th style={{ padding: '8px 10px' }}>Missing</th>
                  <th style={{ padding: '8px 10px', width: 90 }}>Status</th>
                  <th style={{ padding: '8px 10px', width: 110 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={9} style={{ padding: '40px 20px', textAlign: 'center', fontSize: 12, color: 'var(--text-3)' }}>
                      Loading candidates from server...
                    </td>
                  </tr>
                ) : pageRows.length === 0 ? (
                  <tr>
                    <td colSpan={9}>
                      <EmptyState
                        title="No candidates match"
                        description="Try adjusting the search or filter."
                      />
                    </td>
                  </tr>
                ) : (
                  pageRows.map((c, i) => {
                    const score = c.scoreBreakdown?.total ?? c.score ?? 0;
                    const rank = c.rank ?? '—';
                    return (
                      <tr
                        key={c.id}
                        style={{
                          borderBottom: '1px solid var(--border)',
                          cursor: 'pointer',
                          opacity: c.status === 'rejected' ? 0.55 : 1,
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-subtle)')}
                        onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                        onClick={() => openDrawer(c)}
                      >
                        {/* Rank */}
                        <td style={{ padding: '9px 10px', fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--text-3)', textAlign: 'center' }}>
                          {rank}
                        </td>
                        {/* Name */}
                        <td style={{ padding: '9px 10px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div
                              style={{
                                width: 26,
                                height: 26,
                                borderRadius: '50%',
                                background: 'var(--bg-hover)',
                                border: '1px solid var(--border)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: 10,
                                fontWeight: 600,
                                color: 'var(--text-2)',
                                flexShrink: 0,
                              }}
                            >
                              {c.name.split(' ').map((n) => n[0]).join('')}
                            </div>
                            <div>
                              <p style={{ fontSize: 13, fontWeight: 500 }}>{c.name}</p>
                              <p style={{ fontSize: 11, color: 'var(--text-3)' }}>{c.email || ''}</p>
                            </div>
                          </div>
                        </td>
                        {/* Score */}
                        <td style={{ padding: '9px 10px', minWidth: 130 }}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <ScoreBadge score={score} />
                            <ScoreBar score={score} />
                          </div>
                        </td>
                        {/* Exp */}
                        <td style={{ padding: '9px 10px', fontSize: 12, color: 'var(--text-2)', fontFamily: 'var(--font-mono)' }}>
                          {c.experience != null ? `${c.experience}y` : '—'}
                        </td>
                        {/* Education */}
                        <td style={{ padding: '9px 10px', fontSize: 11, color: 'var(--text-2)', maxWidth: 110 }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block' }}>
                            {c.education ? c.education.split(',')[0].split('—')[0].trim() : '—'}
                          </span>
                        </td>
                        {/* Skills */}
                        <td style={{ padding: '9px 10px', maxWidth: 200 }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
                            {(c.matchedSkills || c.skills || []).slice(0, 4).map((s) => (
                              <span
                                key={s}
                                style={{
                                  fontSize: 10,
                                  padding: '1px 5px',
                                  background: 'var(--bg-subtle)',
                                  border: '1px solid var(--border)',
                                  borderRadius: 2,
                                  fontFamily: 'var(--font-mono)',
                                  color: 'var(--text-2)',
                                }}
                              >
                                {s}
                              </span>
                            ))}
                            {(c.matchedSkills || c.skills || []).length > 4 && (
                              <span style={{ fontSize: 10, color: 'var(--text-3)' }}>
                                +{(c.matchedSkills || c.skills || []).length - 4}
                              </span>
                            )}
                          </div>
                        </td>
                        {/* Missing */}
                        <td style={{ padding: '9px 10px', maxWidth: 150 }}>
                          {c.missingSkills?.length > 0 ? (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
                              {c.missingSkills.slice(0, 2).map((s) => (
                                <span
                                  key={s}
                                  style={{
                                    fontSize: 10,
                                    padding: '1px 5px',
                                    background: 'var(--red-bg)',
                                    border: '1px solid #fecaca',
                                    borderRadius: 2,
                                    fontFamily: 'var(--font-mono)',
                                    color: 'var(--red)',
                                  }}
                                >
                                  {s}
                                </span>
                              ))}
                              {c.missingSkills.length > 2 && (
                                <span style={{ fontSize: 10, color: 'var(--text-3)' }}>
                                  +{c.missingSkills.length - 2}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span style={{ fontSize: 11, color: 'var(--green)' }}>None</span>
                          )}
                        </td>
                        {/* Status */}
                        <td style={{ padding: '9px 10px' }}>
                          <StatusBadge status={c.status} shortlisted={c.shortlisted} />
                        </td>
                        {/* Actions */}
                        <td
                          style={{ padding: '9px 10px' }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                            <button
                              onClick={() => toggleShortlist(c.id)}
                              title={c.shortlisted ? 'Remove from shortlist' : 'Shortlist'}
                              style={{
                                background: 'none',
                                border: 'none',
                                cursor: 'pointer',
                                padding: 4,
                                color: c.shortlisted ? 'var(--orange)' : 'var(--text-3)',
                                borderRadius: 3,
                              }}
                            >
                              <Star size={13} fill={c.shortlisted ? 'currentColor' : 'none'} />
                            </button>
                            <button
                              onClick={() => openDrawer(c)}
                              title="View resume"
                              style={{
                                background: 'none',
                                border: 'none',
                                cursor: 'pointer',
                                padding: '3px 6px',
                                color: 'var(--text-3)',
                                borderRadius: 3,
                                fontSize: 10,
                                fontFamily: 'var(--font-sans)',
                              }}
                            >
                              View
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div
              style={{
                padding: '10px 16px',
                borderTop: '1px solid var(--border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: 'var(--bg-subtle)',
              }}
            >
              <span style={{ fontSize: 11, color: 'var(--text-3)' }}>
                {counts.total} results · page {page} of {totalPages}
              </span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page === 1}
                  style={{
                    padding: '3px 10px',
                    fontSize: 12,
                    border: '1px solid var(--border-strong)',
                    borderRadius: 3,
                    background: 'white',
                    cursor: page === 1 ? 'not-allowed' : 'pointer',
                    opacity: page === 1 ? 0.4 : 1,
                  }}
                >
                  ‹ Prev
                </button>
                {Array.from({ length: Math.min(totalPages,5) }, (_, i) => Math.max(1,Math.min(page-2,totalPages-4))+i).map((n) => (
                  <button
                    key={n}
                    onClick={() => setPage(n)}
                    style={{
                      padding: '3px 8px',
                      fontSize: 12,
                      border: `1px solid ${n === page ? 'var(--text)' : 'var(--border-strong)'}`,
                      borderRadius: 3,
                      background: n === page ? 'var(--text)' : 'white',
                      color: n === page ? 'white' : 'var(--text-2)',
                      cursor: 'pointer',
                      fontFamily: 'var(--font-mono)',
                    }}
                  >
                    {n}
                  </button>
                ))}
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page === totalPages}
                  style={{
                    padding: '3px 10px',
                    fontSize: 12,
                    border: '1px solid var(--border-strong)',
                    borderRadius: 3,
                    background: 'white',
                    cursor: page === totalPages ? 'not-allowed' : 'pointer',
                    opacity: page === totalPages ? 0.4 : 1,
                  }}
                >
                  Next ›
                </button>
              </div>
            </div>
          )}
        </Card>
      </div>

      {/* Candidate drawer */}
      {selected && (
        <Modal label="Candidate details" onDismiss={()=>setSelectedId(null)}>
        <>
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(0,0,0,0.2)',
              zIndex: 99,
            }}
            onClick={() => setSelectedId(null)}
          />
          <CandidateDrawer
            candidate={{...(detail?._id === selectedId ? detail : {}), ...selected}}
            onClose={() => setSelectedId(null)}
            onShortlist={toggleShortlist}
            onReject={rejectCandidate}
            onNote={saveNote}
          />
        </>
        </Modal>
      )}

      {/* Add Candidate Modal */}
      {showAddModal && (
        <Modal label="Add candidate" onDismiss={()=>!candSaving && !parsingFile && cancelCandidate()}>
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.4)',
            backdropFilter: 'blur(3px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            animation: 'fadeIn 0.15s ease-out'
          }}
        >
          <div
            style={{
              background: 'var(--bg-panel)',
              border: '1px solid var(--border)',
              borderRadius: 8,
              padding: 24,
              width: '100%',
              maxWidth: 420,
              boxShadow: '0 8px 32px rgba(0,0,0,0.12)',
            }}
          >
            <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 4, color: 'var(--text)' }}>Add New Candidate</h3>
            <p style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 20 }}>
              Manually insert a candidate profile. Scores use the session’s published rubric.
            </p>

            <form onSubmit={handleAddCandidate} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* Resume Upload Box */}
              <div
                style={{
                  border: '1px dashed var(--border-strong)',
                  borderRadius: 6,
                  padding: '12px 14px',
                  background: 'var(--bg-subtle)',
                  textAlign: 'center',
                  position: 'relative',
                  transition: 'all 0.15s ease',
                }}
              >
                {parsingFile ? (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '4px 0' }}>
                    <Loader2 style={{ animation: 'spin 1.2s linear infinite' }} size={16} color="var(--accent)" />
                    <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--text-2)' }}>Parsing resume text on server...</span>
                  </div>
                ) : attachedResumeId ? (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <div style={{ padding: 4, background: 'var(--green-bg)', borderRadius: 3, border: '1px solid #bbf7d0', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <CheckCircle2 size={12} color="var(--green)" />
                      </div>
                      <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--text-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={attachedResumeName}>
                        {attachedResumeName}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        clearCandidateForm();
                      }}
                      style={{
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        fontSize: 10,
                        color: 'var(--red)',
                        fontWeight: 500,
                        padding: 0,
                      }}
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <div>
                    <label
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: 4,
                        cursor: 'pointer',
                      }}
                    >
                      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: 4 }}>
                        ✦ Attach Resume & Auto-fill
                      </span>
                      <span style={{ fontSize: 10, color: 'var(--text-3)' }}>
                        Supports PDF, DOCX (Max 5MB)
                      </span>
                      <input
                        type="file"
                        accept=".pdf,.docx"
                        onChange={handleAttachResume}
                        style={{ display: 'none' }}
                      />
                    </label>
                  </div>
                )}
              </div>

              <Input
                label="Full Name"
                placeholder="e.g. John Doe"
                value={candName}
                onChange={(e) => setCandName(e.target.value)}
                required
                autoFocus
              />

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Input
                  label="Email"
                  placeholder="john@example.com"
                  type="email"
                  value={candEmail}
                  onChange={(e) => setCandEmail(e.target.value)}
                />
                <Input
                  label="Phone"
                  placeholder="(123) 456-7890"
                  value={candPhone}
                  onChange={(e) => setCandPhone(e.target.value)}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Input
                  label="Experience (Years)"
                  type="number"
                  min="0"
                  max="40"
                  value={candExp}
                  onChange={(e) => setCandExp(e.target.value)}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.1fr 0.9fr', gap: 12 }}>
                <Input
                  label="Education Degree"
                  placeholder="e.g. Master's"
                  value={candEdu}
                  onChange={(e) => setCandEdu(e.target.value)}
                />
                <Input
                  label="College/University"
                  placeholder="e.g. Stanford"
                  value={candCollege}
                  onChange={(e) => setCandCollege(e.target.value)}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Input
                  label="Last Role / Position"
                  placeholder="e.g. Frontend Engineer"
                  value={candRole}
                  onChange={(e) => setCandRole(e.target.value)}
                />
                <Input
                  label="Last Company"
                  placeholder="e.g. Google"
                  value={candCompany}
                  onChange={(e) => setCandCompany(e.target.value)}
                />
              </div>

              <Input
                label="Skills (comma separated)"
                placeholder="e.g. react, node, typescript"
                value={candSkills}
                onChange={(e) => setCandSkills(e.target.value)}
              />

              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
                <button
                  type="button"
                  onClick={cancelCandidate} disabled={parsingFile || candSaving}
                  style={{
                    padding: '6px 12px',
                    background: 'none',
                    border: 'none',
                    fontSize: 12,
                    cursor: 'pointer',
                    color: 'var(--text-2)',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={candSaving}
                  style={{
                    padding: '6px 18px',
                    background: 'var(--accent)',
                    color: 'white',
                    border: 'none',
                    borderRadius: 4,
                    fontSize: 12,
                    fontWeight: 500,
                    cursor: candSaving ? 'not-allowed' : 'pointer',
                    opacity: candSaving ? 0.6 : 1,
                  }}
                >
                  {candSaving ? 'Saving...' : 'Add Candidate'}
                </button>
              </div>
            </form>
          </div>
        </div>
        </Modal>
      )}

      {/* Update JD Modal */}
      {showJdModal && (
        <Modal label="Update job description" onDismiss={()=>!jdSaving && setShowJdModal(false)}>
        <div style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(3px)' }} onClick={() => !jdSaving && setShowJdModal(false)} />
          <div style={{ position: 'relative', width: '90%', maxWidth: 700, background: 'var(--bg-panel)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow)', display: 'flex', flexDirection: 'column', maxHeight: '85vh', animation: 'fadeIn 0.2s ease-out' }}>
            {/* Header */}
            <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ fontSize: 16, fontWeight: 600 }}>Update Job Description</h3>
              <button aria-label="Close dialog" onClick={() => setShowJdModal(false)} style={{ background: 'none', border: 'none', color: 'var(--text-3)', cursor: 'pointer' }}><X size={18} /></button>
            </div>
            
            {/* Content */}
            <div style={{ padding: 20, overflowY: 'auto' }}>
              {jdLoading ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: 40, color: 'var(--text-3)' }}>
                  <Loader2 size={24} className="spin" />
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <Input
                    label="Job Title"
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                    placeholder="e.g. Senior Frontend Engineer"
                    required
                  />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-2)', textTransform: 'uppercase' }}>
                      Job Description Text
                    </label>
                    <textarea
                      value={jdContent}
                      onChange={(e) => setJdContent(e.target.value)}
                      placeholder="Paste the full job description here..."
                      style={{
                        width: '100%',
                        height: 250,
                        padding: 12,
                        borderRadius: 'var(--radius)',
                        border: '1px solid var(--border)',
                        background: 'transparent',
                        color: 'var(--text)',
                        resize: 'vertical',
                        fontSize: 13,
                        lineHeight: 1.6
                      }}
                    />
                    <p style={{ fontSize: 11, color: 'var(--text-3)' }}>
                      Changing this will automatically re-score all candidates against the new requirements.
                    </p>
                  </div>
                </div>
              )}
            </div>
            
            {/* Footer */}
            <div style={{ padding: '12px 20px', borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'flex-end', gap: 8, background: 'var(--bg-subtle)' }}>
              <Button variant="ghost" onClick={() => setShowJdModal(false)} disabled={jdSaving}>Cancel</Button>
              <Button variant="accent" onClick={handleUpdateJd} disabled={jdLoading} loading={jdSaving}>
                <CheckCircle2 size={14} style={{ marginRight: 6 }} />
                Save & Re-score
              </Button>
            </div>
          </div>
        </div>
        </Modal>
      )}

      {/* Weights Modal */}
      {showWeightsModal && (
        <Modal label="Scoring weights" onDismiss={()=>!weightsSaving && setShowWeightsModal(false)}>
        <div style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(3px)' }} onClick={() => !weightsSaving && setShowWeightsModal(false)} />
          <div style={{ position: 'relative', width: '90%', maxWidth: 500, background: 'var(--bg-panel)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow)', display: 'flex', flexDirection: 'column', maxHeight: '85vh', animation: 'fadeIn 0.2s ease-out' }}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ fontSize: 16, fontWeight: 600 }}>Calibrate Scoring Ratios</h3>
              <button aria-label="Close dialog" onClick={() => setShowWeightsModal(false)} style={{ background: 'none', border: 'none', color: 'var(--text-3)', cursor: 'pointer' }}><X size={18} /></button>
            </div>
            
            <div style={{ padding: 20, overflowY: 'auto' }}>
              {weightsLoading ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: 40, color: 'var(--text-3)' }}>
                  <Loader2 size={24} className="spin" />
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                  <p style={{ fontSize: 12, color: 'var(--text-2)' }}>
                    Adjust the relative importance of different factors for this pipeline. The sum will automatically remain 100%.
                  </p>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                      <span style={{ fontWeight: 500, color: 'var(--text-2)' }}>🛠️ Technical Skills</span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{weights.skills}%</span>
                    </div>
                    <input type="range" min="0" max="100" value={weights.skills} onChange={(e) => handleWeightChange('skills', e.target.value)} style={{ accentColor: 'var(--accent)', cursor: 'pointer', width: '100%' }} />
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                      <span style={{ fontWeight: 500, color: 'var(--text-2)' }}>💼 Years of Experience</span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{weights.experience}%</span>
                    </div>
                    <input type="range" min="0" max="100" value={weights.experience} onChange={(e) => handleWeightChange('experience', e.target.value)} style={{ accentColor: 'var(--accent)', cursor: 'pointer', width: '100%' }} />
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                      <span style={{ fontWeight: 500, color: 'var(--text-2)' }}>🎓 Education Levels</span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{weights.education}%</span>
                    </div>
                    <input type="range" min="0" max="100" value={weights.education} onChange={(e) => handleWeightChange('education', e.target.value)} style={{ accentColor: 'var(--accent)', cursor: 'pointer', width: '100%' }} />
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                      <span style={{ fontWeight: 500, color: 'var(--text-2)' }}>Optional skills</span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{weights.keyword}%</span>
                    </div>
                    <input type="range" min="0" max="100" value={weights.keyword} onChange={(e) => handleWeightChange('keyword', e.target.value)} style={{ accentColor: 'var(--accent)', cursor: 'pointer', width: '100%' }} />
                  </div>

                  <div style={{ marginTop: 10, padding: 10, borderRadius: 4, background: 'var(--bg-subtle)', border: '1.5px dashed var(--border)' }}>
                    <p style={{ fontSize: 11, color: 'var(--text-2)', display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                      <Sparkles size={12} color="var(--accent)" />
                      Formula breakdown sum: 100% verified.
                    </p>
                    <div style={{ display: 'flex', height: 8, borderRadius: 4, overflow: 'hidden', marginTop: 8 }}>
                      <div style={{ width: `${weights.skills}%`, background: 'var(--accent)', height: '100%' }} />
                      <div style={{ width: `${weights.experience}%`, background: 'var(--green)', height: '100%' }} />
                      <div style={{ width: `${weights.education}%`, background: 'var(--orange)', height: '100%' }} />
                      <div style={{ width: `${weights.keyword}%`, background: 'var(--yellow)', height: '100%' }} />
                    </div>
                  </div>
                </div>
              )}
            </div>
            
            <div style={{ padding: '12px 20px', borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'flex-end', gap: 8, background: 'var(--bg-subtle)' }}>
              <Button variant="ghost" onClick={() => setShowWeightsModal(false)} disabled={weightsSaving}>Cancel</Button>
              <Button variant="accent" onClick={handleSaveWeights} disabled={weightsLoading} loading={weightsSaving}>
                <CheckCircle2 size={14} style={{ marginRight: 6 }} />
                Save & Re-score
              </Button>
            </div>
          </div>
        </div>
        </Modal>
      )}
    </AppShell>
  );
}
