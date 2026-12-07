// The document scanner: a camera photo of a page, cleaned up in the overlay (greys, paper whitened, ink darkened),
// saved here as a one-page PDF in Documents/Jarvis scans. Always a new file, never one overwritten, and only where
// write_file could write (safety.mjs checkWrite). The PDF is written by hand: one page holding the JPEG as it is.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { SAFE, checkWrite } from './safety.mjs';

const isJpeg = (b) => Buffer.isBuffer(b) && b.length > 4 && b[0] === 0xff && b[1] === 0xd8;

/** A one-page PDF showing the JPEG at w×h px, on an A4-ish page fitted to the picture (72 dpi points). */
export function jpegToPdf(jpeg, w, h) {
  if (!isJpeg(jpeg)) throw new Error('That scan is not a picture.');
  if (!(w > 0 && h > 0)) throw new Error('The scan has no size.');
  // Fit inside A4 (595×842 points), portrait or landscape like the picture.
  const [pw, ph] = w > h ? [842, 595] : [595, 842];
  const k = Math.min(pw / w, ph / h), iw = +(w * k).toFixed(2), ih = +(h * k).toFixed(2);
  const draw = Buffer.from(`q ${iw} 0 0 ${ih} 0 0 cm /Im0 Do Q`);
  const parts = [], offsets = [];
  let len = 0;
  const push = (b) => { const buf = Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1'); parts.push(buf); len += buf.length; };
  const obj = (n, head, stream = null) => {
    offsets[n] = len;
    push(`${n} 0 obj\n${head}\n`);
    if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); }
    push('endobj\n');
  };
  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${iw} ${ih}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  obj(4, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  obj(5, `<< /Length ${draw.length} >>`, draw);
  const xref = len;
  push(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}

/** A PDF with one page per JPEG ({ jpeg, w, h }), each page the picture's own shape (fitted inside A4). */
export function jpegsToPdf(pagesIn) {
  const list = (pagesIn ?? []).filter((p) => p);
  if (!list.length) throw new Error('There are no pages.');
  for (const p of list) { if (!isJpeg(p.jpeg)) throw new Error('A page is not a picture.'); if (!(p.w > 0 && p.h > 0)) throw new Error('A page has no size.'); }
  const parts = [], offsets = [];
  let len = 0;
  const push = (b) => { const buf = Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1'); parts.push(buf); len += buf.length; };
  const obj = (n, head, stream = null) => {
    offsets[n] = len;
    push(`${n} 0 obj\n${head}\n`);
    if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); }
    push('endobj\n');
  };
  // 1 catalog, 2 pages, then three objects per page: the page, its picture, its drawing.
  const kids = list.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${list.length} >>`);
  list.forEach(({ jpeg, w, h }, i) => {
    const n = 3 + i * 3, [pw, ph] = w > h ? [842, 595] : [595, 842];
    const k = Math.min(pw / w, ph / h), iw = +(w * k).toFixed(2), ih = +(h * k).toFixed(2);
    const draw = Buffer.from(`q ${iw} 0 0 ${ih} 0 0 cm /Im0 Do Q`);
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${iw} ${ih}] /Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`);
    obj(n + 1, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
    obj(n + 2, `<< /Length ${draw.length} >>`, draw);
  });
  const count = 3 + list.length * 3, xref = len;
  push(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}
/** Saves whiteboard pages (JPEGs) as "Whiteboard <date> <time>.pdf" in dir, never overwriting. Returns its path. */
export async function savePages(pagesIn, { dir, home, now = new Date(), fs = fsp, readOnly = [] } = {}) {
  const pdf = jpegsToPdf(pagesIn);
  const two = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}`;
  for (let i = 1; i <= 50; i++) {
    const f = path.join(dir, `Whiteboard ${stamp}${i > 1 ? ` (${i})` : ''}.pdf`);
    const v = checkWrite(f, home, { exists: false, readOnly });
    if (v.level !== SAFE) throw new Error(v.reason);
    await fs.mkdir(dir, { recursive: true });
    try { await fs.writeFile(f, pdf, { flag: 'wx' }); return f; } catch (e) { if (e?.code !== 'EEXIST') throw e; }
  }
  throw new Error('There are too many whiteboards with that name already.');
}

/** Saves a scan as "Scan <date> <time>.pdf" in dir (" (2)" and on when taken). Returns its path. */
export async function saveScan(jpeg, { dir, home, w, h, now = new Date(), fs = fsp, readOnly = [] } = {}) {
  const pdf = jpegToPdf(jpeg, w, h);
  const two = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}`;
  for (let i = 1; i <= 50; i++) {
    const f = path.join(dir, `Scan ${stamp}${i > 1 ? ` (${i})` : ''}.pdf`);
    const v = checkWrite(f, home, { exists: false, readOnly });
    if (v.level !== SAFE) throw new Error(v.reason);
    await fs.mkdir(dir, { recursive: true });
    try { await fs.writeFile(f, pdf, { flag: 'wx' }); return f; } catch (e) { if (e?.code !== 'EEXIST') throw e; }
  }
  throw new Error('There are too many scans with that name already.');
}
