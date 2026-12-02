export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export interface EmailContent {
  title: string;
  paragraphs: string[];
  cta?: { label: string; url: string };
  footer?: string;
  /** A short value shown in a big box (e.g. a gift code). Always left-to-right. */
  highlight?: string;
}

/** Minimal RTL (Arabic) email layout. All dynamic text is HTML-escaped (child names and dedications are user input). */
export function renderEmail(c: EmailContent): { html: string; text: string } {
  const paragraphs = c.paragraphs.map((p) => `<p style="margin:0 0 14px;line-height:1.8">${escapeHtml(p)}</p>`).join('');
  const cta = c.cta
    ? `<p style="margin:24px 0"><a href="${escapeHtml(c.cta.url)}" style="background:#3a2fd1;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;display:inline-block">${escapeHtml(c.cta.label)}</a></p>
       <p style="margin:0 0 14px;font-size:12px;color:#666;word-break:break-all" dir="ltr">${escapeHtml(c.cta.url)}</p>`
    : '';
  const highlight = c.highlight
    ? `<p style="margin:18px 0;text-align:center"><span dir="ltr" style="display:inline-block;font-family:Consolas,monospace;font-size:24px;letter-spacing:3px;background:#f1f0ff;color:#3a2fd1;border:2px dashed #3a2fd1;border-radius:10px;padding:12px 22px">${escapeHtml(c.highlight)}</span></p>`
    : '';
  const footer = c.footer ? `<p style="margin:24px 0 0;font-size:12px;color:#888">${escapeHtml(c.footer)}</p>` : '';

  const html = `<!doctype html><html dir="rtl" lang="ar"><body style="font-family:Tahoma,Arial,sans-serif;background:#f4f5f9;margin:0;padding:24px">
<div style="max-width:560px;margin:auto;background:#fff;border-radius:12px;padding:28px">
<h2 style="margin:0 0 18px;color:#3a2fd1">${escapeHtml(c.title)}</h2>${paragraphs}${highlight}${cta}${footer}
<hr style="border:none;border-top:1px solid #eee;margin:24px 0 12px"><p style="margin:0;font-size:12px;color:#999">حكاية باسمك · Hekaya Bismak</p>
</div></body></html>`;

  const text = [c.title, '', ...c.paragraphs, ...(c.highlight ? ['', c.highlight] : []), ...(c.cta ? ['', `${c.cta.label}: ${c.cta.url}`] : []), ...(c.footer ? ['', c.footer] : [])].join('\n');
  return { html, text };
}
