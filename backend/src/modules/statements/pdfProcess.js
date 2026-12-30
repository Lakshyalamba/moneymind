import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { importError } from '../imports/source.js';

const script = fileURLToPath(new URL('../../../statement-worker/extract.py', import.meta.url));
export const pdfBytes = 768 * 1024;
export const deadlineMs = 4500;
const outputLimit = 512 * 1024;
let active = 0;

const messages = {
  PDF_ACTIVE_CONTENT: 'This PDF contains active document features',
  PDF_INVALID: 'The document is not a supported PDF',
  PDF_PASSWORD_REQUIRED: 'Password-protected PDFs are unsupported',
  PDF_PAGE_LIMIT: 'Use a PDF with at most 12 pages',
  PDF_RESOURCE_LIMIT: 'The PDF exceeds the extraction resource limits',
  PDF_LAYOUT_UNSUPPORTED: 'This PDF layout is unsupported',
  PDF_SCANNED_UNSUPPORTED: 'This PDF has no selectable text. Scanned statements are unsupported',
  PDF_SIZE_LIMIT: 'Use a PDF up to 768 KiB',
  PDF_ENGINE_UNAVAILABLE: 'PDF extraction is unavailable on this server',
  PDF_TIMEOUT: 'PDF extraction exceeded its time limit',
  PDF_BUSY: 'The PDF extractor is busy. Try again shortly',
  PDF_CANCELLED: 'The PDF extraction was cancelled'
};

function failure(code) {
  const status = ['PDF_ENGINE_UNAVAILABLE', 'PDF_BUSY'].includes(code) ? 503 : code === 'PDF_TIMEOUT' ? 408 : 422;
  return importError(messages[code], 'file', code, status);
}

export async function extractPdf(bytes, { signal, python = process.env.MONEYMIND_STATEMENT_PYTHON, timeout = deadlineMs } = {}) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > pdfBytes) throw failure('PDF_SIZE_LIMIT');
  if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw failure('PDF_INVALID');
  if (!python?.startsWith('/')) throw failure('PDF_ENGINE_UNAVAILABLE');
  if (signal?.aborted) throw failure('PDF_CANCELLED');
  if (active >= 2) throw failure('PDF_BUSY');
  active++;
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(python, ['-IB', script], { env: {}, stdio: ['pipe', 'pipe', 'ignore'] });
      const chunks = [];
      let size = 0;
      let stopped;
      const stop = code => {
        stopped ??= code;
        child.kill('SIGKILL');
      };
      const abort = () => stop('PDF_CANCELLED');
      const timer = setTimeout(() => stop('PDF_TIMEOUT'), timeout);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      child.once('error', () => { stopped ??= 'PDF_ENGINE_UNAVAILABLE'; });
      child.stdin.on('error', () => {});
      child.stdout.on('data', chunk => {
        size += chunk.length;
        if (size > outputLimit) stop('PDF_RESOURCE_LIMIT');
        else if (!stopped) chunks.push(chunk);
      });
      child.once('close', (code, reason) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (stopped) return reject(failure(stopped));
        if (reason || code === 73) return reject(failure('PDF_RESOURCE_LIMIT'));
        if (code !== 0) return reject(failure('PDF_ENGINE_UNAVAILABLE'));
        try {
          const output = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (Object.hasOwn(messages, output.error)) return reject(failure(output.error));
          if (!Array.isArray(output.pages) || !output.pages.length || output.pages.length > 12 ||
              typeof output.engine !== 'string') return reject(failure('PDF_INVALID'));
          return resolve(output);
        } catch {
          return reject(failure('PDF_INVALID'));
        }
      });
      child.stdin.end(bytes);
    });
  } finally {
    active--;
  }
}
