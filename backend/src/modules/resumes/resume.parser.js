const { execFile } = require('node:child_process');
const { SaxesParser } = require('saxes');
const yauzl = require('yauzl');
const { evidence } = require('../../lib/scorer');

// Read only the Word document body. Images, embedded files and external relationships are never opened.
function wordText(xml) {
  const parser = new SaxesParser({ xmlns:true });
  const namespaces = new Set(['http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    'http://purl.oclc.org/ooxml/wordprocessingml/main']);
  const pieces = [];
  let inText = false, document = false;
  parser.on('doctype', () => { throw new Error('Document type declarations are unsupported'); });
  parser.on('opentag', tag => {
    if (!namespaces.has(tag.uri)) return;
    if (tag.local === 'document') document = true;
    if (tag.local === 't') inText = true;
    if (tag.local === 'br' || tag.local === 'p') pieces.push('\n');
    if (tag.local === 'tab') pieces.push(' ');
  });
  parser.on('text', value => { if (inText) pieces.push(value); });
  parser.on('closetag', tag => { if (namespaces.has(tag.uri) && tag.local==='t') inText = false; });
  parser.write(xml).close();
  if (!document) throw new Error('Missing Word document body');
  return pieces.join('');
}

function docxText(buffer) {
  return new Promise((resolve,reject) => yauzl.fromBuffer(buffer,{lazyEntries:true},(err,zip)=>{
    if (err) return reject(new Error('Invalid DOCX archive'));
    let entries = 0, text;
    function abort(error) { zip.close(); reject(error); }
    zip.on('error',abort);
    zip.on('entry',entry=>{
      if (++entries>1024) return abort(new Error('Too many archive entries'));
      if (entry.fileName!=='word/document.xml') return zip.readEntry();
      const limit = 4 * 1024 * 1024;
      if (text!==undefined || entry.uncompressedSize>limit) return abort(new Error('Duplicate or oversized Word body'));
      zip.openReadStream(entry,(error,stream)=>{
        if (error) return abort(error);
        const chunks = [];
        let size = 0;
        stream.on('error',abort);
        stream.on('data',chunk=>{
          size += chunk.length;
          if (size>limit) stream.destroy(new Error('Expanded Word body exceeds limit'));
          else chunks.push(chunk);
        });
        stream.on('end',()=>{
          try { text = wordText(Buffer.concat(chunks).toString('utf8')); zip.readEntry(); }
          catch { abort(new Error('Invalid Word document XML')); }
        });
      });
    });
    zip.on('end',()=>text!==undefined ? resolve(text) : reject(new Error('Missing Word document body')));
    zip.readEntry();
  }));
}

async function extractText(buffer, originalName) {
  let text;
  if (/\.pdf$/i.test(originalName) && buffer.subarray(0,5).toString() === '%PDF-') {
    text = await new Promise((resolve, reject) => {
      const child = execFile('pdftotext', ['-layout','-','-'], { timeout: 10000, maxBuffer: 512 * 1024 },
        (error, stdout) => error ? reject(new Error('PDF extraction failed')) : resolve(stdout));
      child.stdin.on('error', () => {});
      child.stdin.end(buffer);
    });
  } else if (/\.docx$/i.test(originalName) && buffer.subarray(0,4).equals(Buffer.from([80,75,3,4]))) {
    text = await docxText(buffer);
  } else throw new Error('Expected a PDF or DOCX document matching its extension');
  text = text.trim();
  if (!text) throw new Error('No extractable text. Scanned documents require OCR and are unsupported.');
  if (text.length > 150000) throw new Error('Extracted text exceeds limit');
  return text;
}

function parseResume(text) {
  const fields = evidence(text);
  const first = text.split(/\r?\n/)[0].trim();
  return {
    name: /^[\p{L}][\p{L} .'-]{1,79}$/u.test(first) ? first : null,
    email: text.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i)?.[0],
    phone: text.match(/\+?\d[\d ().-]{7,16}\d/)?.[0],
    skills: Object.keys(fields.skills), education: fields.education?.excerpt,
    experience: fields.experience?.value,
  };
}
async function parseDocument(buffer, name) {
  try { return await extractText(buffer,name); }
  catch (err) {
    throw Object.assign(new Error(err.message), { name:'DocumentError',status:422,expose:true });
  }
}
module.exports = { extractText: parseDocument, parseResume };
