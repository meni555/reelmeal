// PDFs auslesen (poppler-utils): Text, Seitenbilder für Gescanntes und das Rezeptfoto
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const problem = (message, status = 422) => Object.assign(new Error(message), { status });

function run(tool, args, maxBuffer = 4_000_000) {
  return new Promise((resolve, reject) => execFile(tool, args, { timeout: 30_000, maxBuffer }, (err, stdout, stderr) => {
    if (!err) return resolve(String(stdout));
    if (err.code === 'ENOENT') return reject(problem('PDF-Import ist nicht installiert (poppler-utils fehlt).', 503));
    if (/incorrect password/i.test(stderr)) return reject(problem('Das PDF ist mit einem Passwort geschützt.'));
    console.error(`${tool}:`, String(stderr || err.message).trim().split('\n').slice(-2).join(' | '));
    reject(problem('Das PDF konnte nicht gelesen werden.'));
  }));
}

export const isPdf = buf => buf.subarray(0, 1024).includes('%PDF-');

export async function pdfInfo(file) {
  const out = await run('pdfinfo', [file]);
  const size = /^Page size:\s+([\d.]+) x ([\d.]+)/m.exec(out);
  return { pages: Number(/^Pages:\s+(\d+)/m.exec(out)?.[1]) || 0, width: Number(size?.[1]) || 595, height: Number(size?.[2]) || 842 };
}

// Text je Seite. -layout lässt Mengen und Zutaten in einer Zeile; große Lücken kürzen, sie kosten nur Platz
export async function pdfText(file) {
  const out = await run('pdftotext', ['-layout', '-enc', 'UTF-8', file, '-'], 20_000_000);
  return out.replace(/\f$/, '').split('\f').map(page =>
    page.replace(/[^\S\n]{4,}/g, '    ').replace(/[^\S\n]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim());
}

export async function pdfPages(file, dir, size) {
  await run('pdftoppm', ['-jpeg', '-r', '150', '-scale-to', String(size), file, path.join(dir, 'page')]);
  const names = (await fs.readdir(dir)).filter(n => /^page-\d+\.jpg$/.test(n)).sort((a, b) => parseInt(a.slice(5)) - parseInt(b.slice(5)));
  return Promise.all(names.map(n => fs.readFile(path.join(dir, n))));
}

// Größtes Foto auf diesen Seiten; Logos, Banner, Masken und seitenfüllende Hintergründe zählen nicht
export async function pdfPhoto(file, dir, pages, size) {
  const range = ['-f', String(Math.min(...pages)), '-l', String(Math.max(...pages))];
  const best = (await run('pdfimages', ['-list', ...range, file])).split('\n').slice(2)
    .map(line => line.trim().split(/\s+/))
    .filter(c => c.length >= 14 && c[2] === 'image' && c[5] !== 'cmyk' && pages.includes(+c[0]))
    .map(c => ({ num: c[1], w: +c[3], h: +c[4], ppiX: +c[12], ppiY: +c[13] }))
    .filter(i => Math.min(i.w, i.h) >= 250 && i.w / i.h > 0.4 && i.w / i.h < 3.6)
    .filter(i => !(i.w / i.ppiX * 72 > size.width * 0.85 && i.h / i.ppiY * 72 > size.height * 0.85))
    .sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (!best) return null;
  const out = await fs.mkdtemp(path.join(dir, 'img-'));
  await run('pdfimages', ['-all', ...range, file, path.join(out, 'img')]);
  const name = (await fs.readdir(out)).find(n => n.startsWith(`img-${best.num.padStart(3, '0')}.`));
  return name && /\.(jpg|png)$/.test(name) ? { file: path.join(out, name), jpg: name.endsWith('.jpg') } : null;
}
