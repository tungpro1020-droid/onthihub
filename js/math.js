/**
 * Safe rich text & LaTeX renderer for ÔnThiHub.
 * - Escapes ALL raw HTML first to prevent XSS.
 * - Supports $$...$$, \[...\], $...$, \(...\) math tokens via KaTeX.
 * - Supports lightweight formatting: **bold**, *italic*, `inline code`, line breaks.
 */

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderLatex(expr, displayMode) {
  const clean = expr.trim();
  if (!clean) return '';
  if (typeof window !== 'undefined' && window.katex && typeof window.katex.renderToString === 'function') {
    try {
      return window.katex.renderToString(clean, {
        displayMode,
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      return `<span class="math-fallback">${escapeHtml(clean)}</span>`;
    }
  }
  return `<span class="math-fallback">${escapeHtml(clean)}</span>`;
}

const SAFE_IMG_URL_RE = /^(?:\.\/assets\/[a-zA-Z0-9/_-]+\.(?:png|jpe?g|webp|svg)|https:\/\/[a-zA-Z0-9.-]+\/[a-zA-Z0-9/_.%-]+\.(?:png|jpe?g|webp|svg)(?:\?[^\s"'&<>()]*)?)$/;

function formatPlainSegment(text) {
  // Handle escaped dollar signs \$ -> $
  let safe = escapeHtml(text.replace(/\\\$/g, '\u0000DOLLAR\u0000'));
  // Safe markdown diagram images ![alt](./assets/...)
  safe = safe.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (full, alt, url) => {
    if (!SAFE_IMG_URL_RE.test(url)) return full;
    return `<figure class="q-diagram"><img src="${url}" alt="${alt}" loading="lazy" decoding="async" /></figure>`;
  });
  // Inline code `...`
  safe = safe.replace(/`([^`\n]+)`/g, (_, code) => `<code>${code}</code>`);
  // Bold **...**
  safe = safe.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  // Italic *...*
  safe = safe.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  // Line breaks (avoid extra blank gap around diagram blocks)
  safe = safe.replace(/\r?\n/g, '<br>');
  safe = safe.replace(/(?:<br>)*(<figure class="q-diagram">[\s\S]*?<\/figure>)(?:<br>)*/g, '$1');
  // Restore escaped dollar sign
  safe = safe.replace(/\u0000DOLLAR\u0000/g, '$');
  return safe;
}

const MATH_TOKEN_RE = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(?<!\\)\$(?!\s)(?:\\.|[^$\\\n])+?(?<!\s)\$)/g;

export function renderRichText(raw) {
  if (raw === null || raw === undefined) return '';
  const input = String(raw);
  if (!input) return '';

  const out = [];
  let lastIndex = 0;
  MATH_TOKEN_RE.lastIndex = 0;
  let match;

  while ((match = MATH_TOKEN_RE.exec(input)) !== null) {
    if (match.index > lastIndex) {
      out.push(formatPlainSegment(input.slice(lastIndex, match.index)));
    }
    const token = match[0];
    if (token.startsWith('$$') && token.endsWith('$$')) {
      out.push(renderLatex(token.slice(2, -2), true));
    } else if (token.startsWith('\\[') && token.endsWith('\\]')) {
      out.push(renderLatex(token.slice(2, -2), true));
    } else if (token.startsWith('\\(') && token.endsWith('\\)')) {
      out.push(renderLatex(token.slice(2, -2), false));
    } else if (token.startsWith('$') && token.endsWith('$')) {
      out.push(renderLatex(token.slice(1, -1), false));
    } else {
      out.push(formatPlainSegment(token));
    }
    lastIndex = MATH_TOKEN_RE.lastIndex;
  }

  if (lastIndex < input.length) {
    out.push(formatPlainSegment(input.slice(lastIndex)));
  }

  return out.join('');
}

export function stripToPlainPreview(raw, maxLen = 110) {
  const s = String(raw ?? '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '[Hình] ')
    .replace(/\$\$|\$|\\\(|\\\)|\\\[|\\\]/g, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > maxLen ? s.slice(0, maxLen) + '…' : s;
}
