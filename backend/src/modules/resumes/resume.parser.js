const { execFile } = require('node:child_process');
const mammoth = require('mammoth');
const yauzl = require('yauzl');
const { evidence } = require('../../lib/scorer');

function validateArchive(buffer) {
  return new Promise((resolve, reject) => yauzl.fromBuffer(buffer, { lazyEntries: true }, (err, zip) => {
    if (err) return reject(new Error('Invalid DOCX archive'));
    let bytes = 0, entries = 0, document = false;
    zip.on('error', reject);
    zip.on('entry', entry => {
      bytes += entry.uncompressedSize;
      document ||= entry.fileName === 'word/document.xml';
      if (++entries > 1024 || bytes > 16 * 1024 * 1024) {
        zip.close();
        return reject(new Error('Expanded document exceeds limit'));
      }
      zip.readEntry();
    });
    zip.on('end', () => document ? resolve() : reject(new Error('Missing Word document')));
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
    await validateArchive(buffer);
    text = (await mammoth.extractRawText({ buffer })).value;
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
