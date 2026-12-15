import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileLabels, isNoteName } from './labels.js';

const SEARCH_EXTS = new Set(['.md', '.markdown', '.mdown', '.txt', '.text']);
const IGNORED = new Set(['node_modules', '.git', '.DS_Store']);
const MAX_DEPTH = 6; // mismo límite que /api/tree
const MAX_FILE = 2 * 1024 * 1024; // archivos enormes fuera de la caché
const MAX_TERMS = 8;
const MAX_RESULTS = 50;
const SNIPPET_RADIUS = 60; // ±60 chars alrededor del primer hit
const READ_CONCURRENCY = 16;

const EXT_STRIP = /\.(md|markdown|mdown|txt|text)$/i;

function countOccurrences(hay, needle) {
  let count = 0;
  let at = hay.indexOf(needle);
  while (at !== -1 && count < 10) {
    count += 1;
    at = hay.indexOf(needle, at + needle.length);
  }
  return count;
}

// Recorte del snippet a borde de palabra; los términos no llevan espacios, así
// que colapsar saltos de línea después no puede romper el offsets del hit.
function makeSnippet(text, at, term) {
  let from = Math.max(0, at - SNIPPET_RADIUS);
  let to = Math.min(text.length, at + term.length + SNIPPET_RADIUS);
  if (from > 0) {
    const sp = text.indexOf(' ', from);
    if (sp !== -1 && sp < at) from = sp + 1;
  }
  if (to < text.length) {
    const sp = text.indexOf(' ', to);
    to = sp === -1 ? text.length : sp;
  }
  let snippet = text.slice(from, to).replace(/\s+/g, ' ').trim();
  let matchStart = snippet.toLowerCase().indexOf(term);
  if (matchStart === -1) return null;
  if (from > 0) {
    snippet = `…${snippet}`;
    matchStart += 1;
  }
  return { snippet, matchStart, matchLength: term.length };
}

// Buscador global con caché en memoria validada por mtime/tamaño: cada query
// recorre el árbol (solo readdir+stat) y relee únicamente lo que cambió, por
// lo que los edits hechos desde fuera de la app se recogen sin fs.watch.
export function createSearcher(root) {
  // abs -> { mtimeMs, size, type, path, name, dir, titleLower, pathLower, text, lower }
  const cache = new Map();

  async function collectCandidates(dirAbs, relDir, depth, out) {
    let entries;
    try {
      entries = await fsp.readdir(dirAbs, { withFileTypes: true });
    } catch {
      return; // carpetas ilegibles: se ignoran, como en buildTree
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || IGNORED.has(entry.name)) continue;
      const childRel = relDir ? `${relDir}/${entry.name}` : entry.name;
      const childAbs = path.join(dirAbs, entry.name);
      if (entry.isDirectory()) {
        // Las notas son carpetas -md: solo se indexa su index.md (una nota,
        // sin sus recursos), igual que presenta el árbol.
        if (isNoteName(entry.name)) {
          out.push({
            abs: path.join(childAbs, 'index.md'),
            rel: `${childRel}/index.md`,
            type: 'note'
          });
        } else if (depth < MAX_DEPTH) {
          await collectCandidates(childAbs, childRel, depth + 1, out);
        }
      } else if (entry.isFile() && SEARCH_EXTS.has(path.extname(entry.name).toLowerCase())) {
        out.push({ abs: childAbs, rel: childRel, type: 'file' });
      }
    }
  }

  async function refreshEntries() {
    const candidates = [];
    await collectCandidates(root, '', 0, candidates);
    const alive = new Set();
    const stale = [];
    for (const { abs, rel, type } of candidates) {
      let stat;
      try {
        stat = await fsp.stat(abs);
      } catch {
        continue; // nota sin index.md todavía: nada que indexar
      }
      if (!stat.isFile() || stat.size > MAX_FILE) continue;
      alive.add(abs);
      const cached = cache.get(abs);
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) continue;
      stale.push({ abs, rel, type, mtimeMs: stat.mtimeMs, size: stat.size });
    }
    for (const abs of cache.keys()) {
      if (!alive.has(abs)) cache.delete(abs);
    }
    // Primera pasada (o archivos cambiados): lecturas en lotes acotados.
    for (let i = 0; i < stale.length; i += READ_CONCURRENCY) {
      const batch = stale.slice(i, i + READ_CONCURRENCY);
      await Promise.all(
        batch.map(async (file) => {
          let text;
          try {
            text = await fsp.readFile(file.abs, 'utf8');
          } catch {
            return; // desapareció entre el stat y la lectura
          }
          const { name, dir } = fileLabels(file.rel);
          const base = name.replace(EXT_STRIP, '');
          const heading = /^#\s+(.+)$/m.exec(text)?.[1]?.trim();
          const title =
            heading && heading.toLowerCase() !== base.toLowerCase() ? `${base} ${heading}` : base;
          cache.set(file.abs, {
            mtimeMs: file.mtimeMs,
            size: file.size,
            type: file.type,
            path: file.rel,
            name,
            dir,
            titleLower: title.toLowerCase(),
            pathLower: file.rel.toLowerCase(),
            text,
            lower: text.toLowerCase()
          });
        })
      );
    }
    return cache.values();
  }

  // AND de términos; null si falta alguno. Puntúa título > ruta > frecuencia.
  function scoreEntry(entry, terms) {
    let score = 0;
    let bestAt = -1;
    let bestTerm = '';
    for (const term of terms) {
      const inTitle = entry.titleLower.includes(term);
      const inPath = entry.pathLower.includes(term);
      const at = entry.lower.indexOf(term);
      if (!inTitle && !inPath && at === -1) return null;
      if (inTitle) score += 3 + (entry.titleLower.startsWith(term) ? 2 : 0);
      if (inPath) score += 2;
      if (at !== -1) {
        score += countOccurrences(entry.lower, term);
        if (bestAt === -1 || at < bestAt) {
          bestAt = at;
          bestTerm = term;
        }
      }
    }
    return { score, bestAt, bestTerm };
  }

  async function search(rawQuery) {
    const q = String(rawQuery ?? '').trim().toLowerCase();
    if (!q) return [];
    const terms = q.split(/\s+/).filter(Boolean).slice(0, MAX_TERMS);
    if (!terms.length) return [];
    const entries = await refreshEntries();
    const results = [];
    for (const entry of entries) {
      const hit = scoreEntry(entry, terms);
      if (!hit) continue;
      const snip = hit.bestAt === -1 ? null : makeSnippet(entry.text, hit.bestAt, hit.bestTerm);
      results.push({
        name: entry.name,
        dir: entry.dir,
        path: entry.path,
        type: entry.type,
        snippet: snip?.snippet ?? '',
        matchStart: snip?.matchStart ?? 0,
        matchLength: snip?.matchLength ?? 0,
        score: hit.score,
        mtime: entry.mtimeMs
      });
    }
    results.sort((a, b) => b.score - a.score || b.mtime - a.mtime);
    return results.slice(0, MAX_RESULTS).map(({ score, mtime, ...rest }) => rest);
  }

  return { search };
}
