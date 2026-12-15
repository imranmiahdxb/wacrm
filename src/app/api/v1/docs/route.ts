// GET /api/v1/docs — the API reference with example responses (HTML; ?format=json for JSON). Public: no data in it.
import { NextResponse } from 'next/server';
import { ENDPOINTS, ERRORS_NOTE } from '@/lib/api/v1/reference';
import { CHANGELOG } from '@/lib/api/v1/changelog';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function GET(request: Request) {
  if (new URL(request.url).searchParams.get('format') === 'json') {
    return NextResponse.json({ endpoints: ENDPOINTS, notes: ERRORS_NOTE, changelog: CHANGELOG });
  }
  const rows = ENDPOINTS.map((e) => `
    <section>
      <h2><span class="m ${e.method}">${e.method}</span> <code>${esc(e.path)}</code></h2>
      <p>${esc(e.summary)}</p>
      <p class="scope">Scope: <code>${esc(e.scope)}</code></p>
      ${e.body ? `<h3>Body</h3><pre>${esc(JSON.stringify(e.body, null, 2))}</pre>` : ''}
      <h3>Example response</h3><pre>${esc(JSON.stringify(e.example, null, 2))}</pre>
    </section>`).join('');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Hermes API</title><style>
body{font:15px/1.5 system-ui,sans-serif;max-width:860px;margin:0 auto;padding:24px;color:#111}
h1{margin:0 0 4px}section{border-top:1px solid #ddd;padding:12px 0}h2{font-size:17px;margin:8px 0}
h3{font-size:13px;margin:10px 0 4px;color:#555}pre{background:#f5f5f4;padding:12px;border-radius:6px;overflow:auto;font-size:12.5px}
code{font-size:13px}.m{display:inline-block;min-width:52px;padding:1px 6px;border-radius:4px;color:#fff;font-size:12px;text-align:center}
.GET{background:#2563eb}.POST{background:#16a34a}.PATCH{background:#d97706}.scope{color:#555;font-size:13px}
</style></head><body><h1>Hermes API</h1><p>${esc(ERRORS_NOTE)}</p>
<p>Older endpoints (contacts, conversations, messages, tasks, next-action, assistant) are unchanged. <a href="?format=json">JSON version</a></p>
${rows}<section><h2>Changelog</h2>${CHANGELOG.map((c) => `<h3>${c.date} · ${c.version}</h3><ul>${c.changes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`).join('')}</section>
</body></html>`;
  return new NextResponse(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}
