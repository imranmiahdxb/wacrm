// His phone's saved contact names, as sent by the reader.

/** Pure: clean entries, digits-only phones, one per phone. */
export function cleanBook(x: unknown): { phone: string; name: string }[] {
  if (!Array.isArray(x)) return [];
  const out = new Map<string, string>();
  for (const c of x.slice(0, 2000)) {
    if (!c || typeof c !== 'object') continue;
    const phone = String((c as { phone?: unknown }).phone ?? '').replace(/\D/g, '');
    const name = String((c as { name?: unknown }).name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (phone.length >= 8 && phone.length <= 15 && name) out.set(phone, name);
  }
  return [...out].map(([phone, name]) => ({ phone, name }));
}

