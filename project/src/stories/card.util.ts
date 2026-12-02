const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Splits a long title into lines of about `max` characters (on spaces). */
function wrap(text: string, max: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const w of text.split(/\s+/)) {
    if ((cur + ' ' + w).trim().length > max && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

/**
 * A5 (148 x 210 mm) printable card as SVG: title, QR code and the short link. Open it in the browser and print (or
 * "save as PDF"). The text is real text (not outlines), so it prints sharply in any language.
 */
export function buildCardSvg(o: { title: string; subtitle?: string; shortUrl: string; qrSvg: string; lang: 'ar' | 'en'; accent?: string }): string {
  const dir = o.lang === 'ar' ? 'rtl' : 'ltr';
  const accent = /^#[0-9a-f]{6}$/i.test(o.accent ?? '') ? o.accent! : '#3a2fd1';
  const qr = o.qrSvg.replace(/^<\?xml[^>]*>\s*/, '').replace('<svg ', '<svg x="39" y="104" width="70" height="70" ');
  const title = wrap(o.title, 22).map((l, i) => `<text x="74" y="${52 + i * 11}" text-anchor="middle" font-size="9" font-weight="700" fill="#14123a">${esc(l)}</text>`).join('');
  const host = o.shortUrl.replace(/^https?:\/\//, '');
  const scan = o.lang === 'ar' ? 'امسح للاستماع الآن' : 'Scan to listen now';
  const brand = o.lang === 'ar' ? 'حكاية باسمك' : 'Hekaya Bismak';
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="148mm" height="210mm" viewBox="0 0 148 210" direction="${dir}" font-family="'IBM Plex Sans Arabic','IBM Plex Sans',Tahoma,Arial,sans-serif">
  <rect width="148" height="210" fill="#ffffff"/>
  <rect width="148" height="34" fill="${accent}"/>
  <circle cx="126" cy="14" r="9" fill="#ffc83d"/>
  <text x="74" y="21" text-anchor="middle" font-size="11" font-weight="700" fill="#ffffff">${esc(brand)}</text>
  ${title}
  ${o.subtitle ? `<text x="74" y="92" text-anchor="middle" font-size="5" fill="#5b5a78">${esc(o.subtitle)}</text>` : ''}
  <rect x="34" y="99" width="80" height="80" rx="5" fill="#ffffff" stroke="${accent}" stroke-width="1"/>
  ${qr}
  <text x="74" y="190" text-anchor="middle" font-size="6" font-weight="700" fill="${accent}">${esc(scan)}</text>
  <text x="74" y="198" text-anchor="middle" font-size="4.5" fill="#5b5a78" direction="ltr">${esc(host)}</text>
</svg>`;
}
