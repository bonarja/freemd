import MarkdownIt from 'markdown-it';
import markdownItHighlightjs from 'markdown-it-highlightjs';
import 'highlight.js/styles/atom-one-dark.css';

const md = new MarkdownIt({ html: false, linkify: true, breaks: true }).use(markdownItHighlightjs);

function safeDecode(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

function toMediaUrl(base, src) {
  const baseParts = base.split('/').filter(Boolean).map(safeDecode);
  const parts = [];
  for (const part of src.split('/')) {
    if (!part || part === '.') continue;
    const decoded = safeDecode(part);
    if (decoded === '..') {
      parts.pop();
      continue;
    }
    parts.push(decoded);
  }
  return `/media/${[...baseParts, ...parts].map(encodeURIComponent).join('/')}`;
}

// El botón vive fuera del <pre> (en un wrapper con position:relative) para
// que no se desplace al hacer scroll horizontal del código, y forma parte del
// HTML renderizado para que morphdom no lo borre al parchear el preview.
// El span .code-copy-pin es un ancla position:sticky de altura 0: en bloques
// largos el botón se pega al borde superior del scroll mientras el bloque
// sigue bajo el cursor. El clic se resuelve por delegación en Editor.svelte.
const COPY_BUTTON =
  '<span class="code-copy-pin">' +
  '<button class="code-copy" type="button" aria-label="Copy code" title="Copy code">' +
  '<svg class="ico-copy" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>' +
  '<svg class="ico-done" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>' +
  '</button>' +
  '</span>';

function withCopyButton(html) {
  return `<div class="code-block">${COPY_BUTTON}${html}</div>`;
}

const fence = md.renderer.rules.fence;
md.renderer.rules.fence = (...args) => withCopyButton(fence(...args));

const codeBlock = md.renderer.rules.code_block;
md.renderer.rules.code_block = (...args) => withCopyButton(codeBlock(...args));

const defaultImage = md.renderer.rules.image;
md.renderer.rules.image = (tokens, index, options, env, self) => {
  const token = tokens[index];
  const src = token.attrGet('src') ?? '';
  if (env?.base !== undefined && src && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(src)) {
    token.attrSet('src', toMediaUrl(env.base, src));
  }
  return defaultImage(tokens, index, options, env, self);
};

export function render(source, base = '') {
  return md.render(source ?? '', { base });
}
