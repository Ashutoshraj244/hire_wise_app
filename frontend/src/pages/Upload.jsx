import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Upload, X, FileText, AlertCircle, CheckCircle2, ChevronRight, Loader2 } from 'lucide-react';
import AppShell, { PageHeader } from '../components/layout/AppShell';
import { Button, Card } from '../components/ui';
import { DEMO_JD } from '../data/seed';
import { useAuth } from '../lib/auth';
import api from '../lib/api';

const ACCEPTED = ['.pdf', '.docx'];
const MAX_SIZE_MB = 5;

function FileRow({ file, status, onRemove }) {
  const ext = file.name.split('.').pop().toUpperCase();
  const sizeMB = (file.size / 1024 / 1024).toFixed(1);

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '8px 12px',
        border: '1px solid var(--border)',
        borderRadius: 4,
        background: 'white',
      }}
    >
      <div
        style={{
          width: 28,
          height: 28,
          borderRadius: 3,
          background: 'var(--bg-subtle)',
          border: '1px solid var(--border)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        <FileText size={13} color="var(--text-2)" />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ fontSize: 12, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {file.name}
        </p>
        <p style={{ fontSize: 11, color: 'var(--text-3)' }}>
          {ext} · {sizeMB} MB
        </p>
      </div>
      {status === 'error' && <AlertCircle size={13} color="var(--red)" />}
      {(
        <button
          aria-label={'Remove '+file.name} onClick={() => onRemove(file)}
          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2, color: 'var(--text-3)' }}
        >
          <X size={13} />
        </button>
      )}
    </div>
  );
}

function ProcessingStep({ label, done, active }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0' }}>
      <div style={{ width: 16, height: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        {done ? (
          <CheckCircle2 size={14} color="var(--green)" />
        ) : active ? (
          <Loader2 size={14} color="var(--accent)" style={{ animation: 'spin 1s linear infinite' }} />
        ) : (
          <div style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--border-strong)' }} />
        )}
      </div>
      <span style={{ fontSize: 12, color: done ? 'var(--text)' : active ? 'var(--text)' : 'var(--text-3)' }}>
        {label}
      </span>
    </div>
  );
}

export default function UploadPage() {
  const navigate = useNavigate();
  const { user, addNewSession } = useAuth();
  const uploadKey = 'hw_upload_' + user._id;
  const [pendingBatch, setPendingBatch] = useState(() => localStorage.getItem(uploadKey));
  const [progress, setProgress] = useState(null);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  const [files, setFiles] = useState([]);

  const [jdText, setJdText] = useState('');
  const [jdError, setJdError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [draggingJd, setDraggingJd] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [processingStep, setProcessingStep] = useState(1);
  const [processResult, setProcessResult] = useState(null);

  const fileInputRef = useRef();
  const jdFileInputRef = useRef();
  const [parsingJd, setParsingJd] = useState(false);

  function validateFile(file) {
    const ext = '.' + file.name.split('.').pop().toLowerCase();
    if (!ACCEPTED.includes(ext)) return `${file.name}: unsupported format`;
    if (file.size > MAX_SIZE_MB * 1024 * 1024) return `${file.name}: exceeds ${MAX_SIZE_MB}MB limit`;
    return null;
  }

  function addFiles(incoming) {
    if (files.length + incoming.length > 20) { setJdError('Choose up to 20 files per batch.'); return; }
    const added = incoming.map(file => {
      const error = validateFile(file);
      return {id:crypto.randomUUID(),file,error,status:error ? 'error' : 'ready'};
    });
    setFiles(prev => [...prev,...added]);
  }

  function handleDrop(e) {
    e.preventDefault();
    setDragging(false);
    addFiles([...e.dataTransfer.files]);
  }

  function handleFileInput(e) {
    addFiles([...e.target.files]);
    e.target.value = '';
  }

  function removeFile(file) {
    setFiles((prev) => prev.filter((f) => f.file !== file));

  }

  async function handleJdFileInput(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setParsingJd(true);
    setJdError('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await api.post('/jobs/parse', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      if (res && res.success && res.text) {
        setJdText(res.text.trim());
      } else {
        setJdError('Failed to parse JD file.');
      }
    } catch (err) {
      console.error(err);
      setJdError(err.message || 'Failed to parse JD file.');
    } finally {
      setParsingJd(false);
      e.target.value = '';
    }
  }

  function forgetBatch(id) {
    if (localStorage.getItem(uploadKey) === id) localStorage.removeItem(uploadKey);
    setPendingBatch(localStorage.getItem(uploadKey));
  }

  async function finishBatch(id, signal, validFiles = []) {
    let batch;
    setProcessingStep(2);
    do {
      batch = await api.get('/resumes/batches/' + id, {
        signal, validateStatus: status => status === 200 || status === 404,
      });
      if (!batch.sessionId) {
        forgetBatch(id);
        throw new Error('This upload is no longer available. Choose the files and try again.');
      }
      setProgress({ done: batch.results.length, total: batch.total });
      if (batch.uploaded && batch.results.length === batch.total) setProcessingStep(3);
      if (!batch.finished) {
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    } while (!batch.finished);

    const outcomes = new Map(validFiles.map((entry, i) => [entry.id, batch.results[i]]));
    setFiles(prev => prev.map(entry => {
      const outcome = outcomes.get(entry.id);
      return outcome && !outcome.ok ? { ...entry, status: 'error', error: entry.file.name + ' — ' + outcome.error } : entry;
    }));
    const errors = batch.results.filter(result => !result.ok);
    if (!batch.uploaded) {
      forgetBatch(id);
      throw new Error(errors.map(result => result.fileName + ' — ' + result.error).join('; '));
    }

    setProcessingStep(3);
    const sessionUrl = '/screening/' + batch.sessionId;
    if (batch.scoring === 'failed') {
      forgetBatch(id);
      throw new Error('Screening failed. Open the session to retry scoring.');
    }
    if (batch.scoring === 'legacy') await api.post(sessionUrl + '/run', {}, { signal });
    const session = await api.get(sessionUrl, { signal });
    const storageKey = Object.keys(sessionStorage).find(key => key.startsWith('hw_import_') &&
      sessionStorage.getItem(key) === session.importKey);
    if (storageKey) sessionStorage.removeItem(storageKey);
    forgetBatch(id);
    addNewSession(session);
    setProcessResult({ parsed: batch.uploaded, errors });
  }

  async function startScreening() {
    const validFiles = files.filter(file => file.status === 'ready');
    if (!pendingBatch && (!validFiles.length || !jdText.trim())) return;
    setJdError('');
    setProcessing(true);
    setProcessResult(null);
    setProgress(null);
    setProcessingStep(1);
    request.current = new AbortController();
    const { signal } = request.current;

    try {
      if (pendingBatch) {
        await finishBatch(pendingBatch, signal);
        return;
      }

      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(jdText));
      const storageKey = 'hw_import_' + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
      const key = sessionStorage.getItem(storageKey) || crypto.randomUUID();
      sessionStorage.setItem(storageKey, key);
      const session = await api.post('/screening/draft', {
        key, description: jdText, title: jdText.trim().split('\n')[0].slice(0, 100),
      }, { signal });

      const id = crypto.randomUUID();
      const formData = new FormData();
      formData.append('sessionId', session._id);
      validFiles.forEach(({ file }) => formData.append('resumes', file));
      localStorage.setItem(uploadKey, id);
      setPendingBatch(id);
      const response = await api.post('/resumes/batches/' + id, formData, {
        signal,
        validateStatus: status => status === 202 || (status >= 400 && status < 500 && status !== 401),
      });
      if (!response.batchId) {
        forgetBatch(id);
        throw new Error(response.message || 'Could not upload the files.');
      }
      await finishBatch(id, signal, validFiles);
    } catch (err) {
      if (!signal.aborted) setJdError(err.message || 'Could not finish screening. Try again.');
    } finally {
      if (!signal.aborted) setProcessing(false);
    }
  }

  const validCount = files.filter((f) => f.status === 'ready').length;
  const errorCount = files.filter((f) => f.status === 'error').length;

  return (
    <AppShell>
      <PageHeader
        title="Screen Resumes"
        subtitle="Upload resumes and a job description to begin scoring"
      />

      <div style={{ padding: '20px 24px', maxWidth: 860, animation: 'fadeIn 0.2s ease-out' }}>
        <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
          {/* Left: Upload zone + file list */}
          <div style={{ flex: 1 }}>
            <p style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)', marginBottom: 8 }}>
              Resume Files
            </p>

            {/* Drop zone */}
            <div
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              role="button" tabIndex={0} aria-label="Choose resumes"
              onKeyDown={e => { if (['Enter',' '].includes(e.key)) { e.preventDefault(); fileInputRef.current?.click(); } }}
              onClick={() => fileInputRef.current?.click()}
              style={{
                border: `2px dashed ${dragging ? 'var(--accent)' : 'var(--border-strong)'}`,
                borderRadius: 6,
                padding: '24px 16px',
                textAlign: 'center',
                cursor: 'pointer',
                background: dragging ? 'var(--accent-light)' : 'var(--bg-panel)',
                transition: 'all 0.15s',
                marginBottom: 10,
              }}
            >
              <Upload size={20} color={dragging ? 'var(--accent)' : 'var(--text-3)'} style={{ margin: '0 auto 8px' }} />
              <p style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)' }}>
                Drop files here or click to browse
              </p>
              <p style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 4 }}>
                PDF, DOCX · Max {MAX_SIZE_MB}MB per file
              </p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.docx"
                style={{ display: 'none' }}
                onChange={handleFileInput}
              />
            </div>

            {/* File list */}
            {files.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 12 }}>
                {files.map(({ file, status, id }) => (
                  <FileRow key={id} file={file} status={status} onRemove={removeFile} />
                ))}
              </div>
            )}

            {/* Status summary */}
            {files.length > 0 && (
              <div style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 4 }}>
                {validCount > 0 && <span style={{ color: 'var(--green)' }}>{validCount} file{validCount !== 1 ? 's' : ''} ready</span>}
                {errorCount > 0 && <span style={{ color: 'var(--red)', marginLeft: 10 }}>{errorCount} could not be added</span>}
              </div>
            )}

            {/* Error list */}
            {files.some(f => f.error) && (
              <div style={{ marginTop: 6 }}>
                {files.filter(f => f.error).map((f) => (
                  <p key={f.id} style={{ fontSize: 11, color: 'var(--red)' }}>{f.error}</p>
                ))}
              </div>
            )}
          </div>

          {/* Right: JD input */}
          <div style={{ flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <p style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)' }}>
                Job Description
              </p>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <button
                  onClick={() => jdFileInputRef.current?.click()}
                  disabled={parsingJd}
                  style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--text)', background: 'var(--bg-subtle)', border: '1px solid var(--border)', borderRadius: 4, cursor: parsingJd ? 'wait' : 'pointer', padding: '4px 8px' }}
                >
                  <Upload size={12} />
                  {parsingJd ? 'Parsing...' : 'Upload JD File'}
                </button>
                <input
                  ref={jdFileInputRef}
                  type="file"
                  accept=".pdf,.docx"
                  style={{ display: 'none' }}
                  onChange={handleJdFileInput}
                />
                <button
                  onClick={() => setJdText(DEMO_JD)}
                  style={{ fontSize: 11, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                >
                  Load demo JD
                </button>
              </div>
            </div>
            <textarea
              value={jdText}
              onChange={(e) => { setJdText(e.target.value); setJdError(''); }}
              placeholder="Paste the full job description here. Include requirements, skills needed, and experience expectations..."
              style={{
                width: '100%',
                minHeight: 260,
                padding: '10px 12px',
                border: `1px solid ${jdError ? 'var(--red)' : 'var(--border-strong)'}`,
                borderRadius: 5,
                fontSize: 12,
                lineHeight: 1.6,
                resize: 'vertical',
                outline: 'none',
                color: 'var(--text)',
                background: 'var(--bg-panel)',
                fontFamily: 'var(--font-sans)',
              }}
            />
            {jdError && <p style={{ fontSize: 11, color: 'var(--red)', marginTop: 4 }}>{jdError}</p>}
            <p style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 6 }}>
              {jdText.length > 0 ? `${jdText.length} characters` : 'The JD is used to extract required skills and score candidates'}
            </p>
          </div>
        </div>

        {/* Processing state */}
        {processing && !processResult && (
          <Card style={{ marginTop: 20, padding: '16px 20px' }}>
            <div role="status">
              <p style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>Processing resumes</p>
              <ProcessingStep label="Uploading files" done={processingStep > 1} active={processingStep === 1} />
              <ProcessingStep
                label={progress ? `Reading files (${progress.done} of ${progress.total})` : 'Waiting to read files'}
                done={processingStep > 2}
                active={processingStep === 2}
              />
              <ProcessingStep label="Scoring against job description" active={processingStep === 3} />
            </div>
          </Card>
        )}

        {/* Result banner */}
        {processResult && (
          <Card
            style={{
              marginTop: 20,
              padding: '14px 16px',
              background: 'var(--green-bg)',
              border: '1px solid #bbf7d0',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <CheckCircle2 size={16} color="var(--green)" />
                <div>
                  <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--green)' }}>
                    {processResult.parsed > 0
                      ? `${processResult.parsed} resume${processResult.parsed !== 1 ? 's' : ''} processed successfully`
                      : 'Processing complete'}
                  </p>
                  {processResult.errors.map(({ fileName, error }, i) => (
                    <p key={i} style={{ fontSize: 11, color: 'var(--text-2)' }}>{fileName} — {error}</p>
                  ))}
                </div>
              </div>
              <button
                onClick={() => navigate('/results')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '6px 12px',
                  background: 'var(--green)',
                  color: 'white',
                  border: 'none',
                  borderRadius: 4,
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                View Results <ChevronRight size={13} />
              </button>
            </div>
          </Card>
        )}

        {/* Start button — hidden while processing, visible otherwise */}
        {!processing && (
          <div style={{ marginTop: 20, display: 'flex', gap: 8 }}>
            <Button
              onClick={startScreening}
              size="lg"
              disabled={!pendingBatch && (validCount === 0 || !jdText.trim())}
              style={{ minWidth: 160 }}
            >
              {pendingBatch ? 'Check Results' : processResult ? 'Screen Again' : 'Start Screening'}
            </Button>
            <p style={{ fontSize: 11, color: 'var(--text-3)', alignSelf: 'center' }}>
              {pendingBatch ? 'Check your last upload' : validCount === 0 ? 'Add at least one resume file' : `${validCount} file${validCount !== 1 ? 's' : ''} queued`}
            </p>
          </div>
        )}

      </div>
    </AppShell>
  );
}
