// Escaping and the small markup helpers every site template shares. Pure.
//
// Safety: feed text and model output are untrusted, and a static page has no
// React-style guard, so EVERY interpolated field goes through escapeHtml, and a
// link is emitted only for http:/https: URLs.

/** Escapes a string for interpolation into HTML text or a double-quoted attribute. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** True only for URLs that may appear in an href: http: and https:. */
export function isSafeLinkUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * One interface string in both languages; the stylesheet shows the one that
 * matches the chosen tab. The page's root language is English, so only the
 * Chinese span needs its own `lang`.
 */
export function bi(en: string, zh: string): string {
  return `<span class="en">${escapeHtml(en)}</span><span class="zh" lang="zh-Hans">${escapeHtml(zh)}</span>`;
}
