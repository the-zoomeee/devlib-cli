/** Unescape literal `\n` sequences and stray Setext hyphens outside code blocks. */
export function normalizeChangelogText(raw) {
  const text = String(raw || '');
  if (!text) return '';
  const codeBlocks = [];
  let masked = text.replace(/(```[\s\S]*?```|`[^`\n]+`)/g, (match) => {
    const token = `\u0000CODE_${codeBlocks.length}\u0000`;
    codeBlocks.push(match);
    return token;
  });

  masked = masked
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n(?=\s*[-*#•]|\s*\d+\.|\\n|\s+[A-Z]|\s|$)/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/([^\n])\n-{1,2}\s*$/g, '$1')
    .replace(/([^\n])\n(-{3,}|={3,})\s*$/g, '$1\n\n$2')
    .replace(/^([^\n\-*#>\s][^\n]*)\n([-*]\s+)/gm, '$1\n\n$2')
    .trim();

  return masked.replace(/\u0000CODE_(\d+)\u0000/g, (_m, i) => codeBlocks[Number(i)]);
}

/**
 * Extract release notes for a specific version heading from a Keep-a-Changelog style
 * `CHANGELOG.md` (e.g. `## [1.2.0] - 2026-12-29` or `## v1.2.0`).
 * Returns the full normalized text if no matching section header is found.
 */
export function extractChangelogSection(raw, version) {
  const normalized = normalizeChangelogText(raw);
  const cleanVer = String(version || '')
    .trim()
    .replace(/^v/i, '');
  if (!cleanVer || !normalized) return normalized;

  const escaped = cleanVer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headerRe = new RegExp(`^#{1,3}\\s+\\[?v?${escaped}\\]?(?:\\s|$|\\b)`, 'im');
  const match = headerRe.exec(normalized);
  if (!match) return normalized;

  const afterHeaderIdx = normalized.indexOf('\n', match.index);
  if (afterHeaderIdx === -1) return '';

  const rest = normalized.slice(afterHeaderIdx + 1);
  const nextHeaderRe = /^#{1,2}\s+/m;
  const nextMatch = nextHeaderRe.exec(rest);
  const section = nextMatch ? rest.slice(0, nextMatch.index) : rest;
  return section.trim();
}
