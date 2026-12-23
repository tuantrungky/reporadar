import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';
import { marked } from 'marked';

const jsdomWindow = new JSDOM('').window;
// DOMPurify expects a WindowLike object in Node.js environments
const DOMPurify = createDOMPurify(jsdomWindow as unknown as Parameters<typeof createDOMPurify>[0]);

const ALLOWED_TAGS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'p',
  'br',
  'hr',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'strong',
  'em',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'a',
];

const ALLOWED_ATTR = ['href', 'title', 'rel', 'target', 'class'];

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    const href = node.getAttribute('href') ?? '';
    if (href && !/^https?:\/\//i.test(href) && !href.startsWith('#')) {
      node.removeAttribute('href');
    } else if (/^https?:\/\//i.test(href)) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  }
});

/**
 * Strictly sanitizes raw HTML against XSS (strips scripts, event handlers, iframes, javascript: URIs).
 */
export function sanitizeHtml(dirtyHtml: string): string {
  return DOMPurify.sanitize(dirtyHtml, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'svg', 'math'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'style'],
    ALLOW_DATA_ATTR: false,
  });
}

/**
 * Renders untrusted Markdown into strictly sanitized HTML, wrapping tables for horizontal scroll.
 */
export function renderSafeMarkdown(markdown: string): string {
  const rawHtml = marked.parse(markdown, {
    async: false,
    gfm: true,
    breaks: false,
  });
  const clean = sanitizeHtml(rawHtml);
  return clean.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (m) => `<div class="table-scroll">${m}</div>`);
}

/**
 * Wraps untrusted repository text inside `<untrusted_repo_content>` boundaries for LLM prompts,
 * neutralizing any closing tag injection attempts inside the source text.
 */
export function wrapUntrustedContent(source: string, content: string): string {
  const safeSource = source.replace(/[^a-zA-Z0-9_.:/-]/g, '_');
  const escaped = content.replace(/<\/untrusted_repo_content>/gi, '&lt;/untrusted_repo_content&gt;');
  return `<untrusted_repo_content source="${safeSource}">\n${escaped}\n</untrusted_repo_content>`;
}
