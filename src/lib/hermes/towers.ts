// ============================================================
// Towers and areas. Hermes saves a building however the chat spelt it
// ("Cresent", "The Crescent", "St. Regis Dubai"); here every spelling
// is tied to one tower with its area, so listings sort Area → Tower →
// Bedrooms. New spellings are placed by the AI (in a batch), using the
// towers already known; Imran's corrections (set_by 'imran') win.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';

/** His areas first; the AI may only pick from this list. */
export const AREAS = [
  'Downtown Dubai', 'Business Bay', 'DIFC', 'Dubai Creek Harbour', 'Dubai Marina', 'JBR', 'Dubai Harbour', 'Emaar Beachfront',
  'Palm Jumeirah', 'Bluewaters', 'City Walk', 'La Mer', 'Mina Rashid & Maritime City', 'Jumeirah', 'Al Wasl', 'Dubai Hills Estate', 'MBR City & Meydan',
  'Sobha Hartland', 'JVC', 'JLT', 'DAMAC Lagoons', 'DAMAC Hills', 'Arabian Ranches', 'Dubai Islands', 'Dubai South',
  'Dubai Investment Park', 'Other',
] as const;

export interface Tower { id: string; name: string; area: string | null; aliases: string[] }

/** Pure: a building name boiled down so spellings of the same tower meet. */
export function normTower(s: string): string {
  return s.toLowerCase()
    .replace(/\bst\.?\s/g, 'st ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(the|residences?|tower|towers|building|by|apartments?)\b/g, ' ')
    .replace(/\btwo\b/g, '2').replace(/\bone\b/g, '1').replace(/\bthree\b/g, '3')
    .replace(/\s+/g, ' ').trim();
}

/** Pure: the known tower a building name belongs to, if any. */
export function matchTower(raw: string, towers: Tower[]): Tower | null {
  const n = normTower(raw);
  if (!n) return null;
  for (const t of towers) {
    if (normTower(t.name) === n || t.aliases.some((a) => normTower(a) === n)) return t;
  }
  return null;
}

/** Pure: a "unit number" that is really a layout or a description ("06 Layout", "03 series", "back facing"). */
export function layoutOf(unitNo: string): string | null {
  return /\b(layout|series|type|facing|floor|view|villa|bed)\b/i.test(unitNo) || !/\d/.test(unitNo) ? unitNo : null;
}

export function buildPlacePrompt(known: Tower[]): string {
  const list = known.slice(0, 150).map((t) => `- ${t.name} (${t.area ?? '?'})`).join('\n') || '(none yet)';
  return `You organise a Dubai real estate broker's listings. For each building name below (as written in WhatsApp chats, often misspelt), give the proper tower name and its area.
Rules:
- If it is the same building as one of the KNOWN TOWERS, use that exact name.
- Otherwise give the building's proper name as Dubai brokers write it (e.g. "Burj Vista 1", "Act One | Act Two", "St. Regis Residences", "Boulevard Crescent", "Vida Residence Downtown"). Keep tower numbers (Tower 1 / Tower 2) when they are different buildings.
- Mina Rashid and Dubai Maritime City buildings (Seagate, Sirdhana, Clearpoint, Ocean Pearl, Nautica, Anwa) go in "Mina Rashid & Maritime City". La Mer buildings go in "La Mer".
- area: one of ${AREAS.map((a) => `"${a}"`).join(', ')}. Use "Other" only if you really cannot tell.
- Different spellings of one building get the same name.
KNOWN TOWERS:
${list}
Return ONLY JSON: [{"raw":"...","tower":"...","area":"..."}]`;
}

/** Pure: parse the AI's answer, keeping only allowed areas. */
export function parsePlacements(text: string): Array<{ raw: string; tower: string; area: string }> {
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) return [];
  try {
    const arr = JSON.parse(m[0]) as Array<Record<string, unknown>>;
    return arr.flatMap((x) => {
      const raw = typeof x.raw === 'string' ? x.raw.trim() : '';
      const tower = typeof x.tower === 'string' ? x.tower.trim().slice(0, 80) : '';
      const area = (AREAS as readonly string[]).includes(x.area as string) ? (x.area as string) : 'Other';
      return raw && tower ? [{ raw, tower, area }] : [];
    });
  } catch {
    return [];
  }
}

export async function loadTowers(db: SupabaseClient, accountId: string): Promise<Tower[]> {
  const { data } = await db.from('towers').select('id, name, area, aliases').eq('account_id', accountId).limit(1000);
  return (data ?? []) as Tower[];
}

/** Every tick: give units without a tower one (known spellings straight away, new ones via one AI batch). */
export async function placeUnits(db: SupabaseClient, accountId: string): Promise<number> {
  const { data: units } = await db.from('units').select('id, building, unit_no, layout').eq('account_id', accountId).is('tower_id', null).limit(300);
  if (!units?.length) return 0;
  let towers = await loadTowers(db, accountId);
  const unknown = [...new Set(units.filter((u) => !matchTower(u.building as string, towers)).map((u) => (u.building as string).trim()))].slice(0, 60);
  if (unknown.length) {
    const config = await loadAiConfig(db, accountId, { requireActive: false });
    if (config) {
      const r = await generateReply({ config, systemPrompt: buildPlacePrompt(towers), messages: [{ role: 'user', content: unknown.join('\n') }] });
      for (const p of parsePlacements(r.text)) {
        const have = towers.find((t) => t.name.toLowerCase() === p.tower.toLowerCase()) ?? matchTower(p.tower, towers);
        if (have) {
          if (!have.aliases.includes(p.raw) && normTower(have.name) !== normTower(p.raw)) {
            have.aliases = [...have.aliases, p.raw];
            await db.from('towers').update({ aliases: have.aliases }).eq('id', have.id);
          }
        } else {
          const { data: made } = await db.from('towers').insert({ account_id: accountId, name: p.tower, area: p.area, aliases: normTower(p.tower) === normTower(p.raw) ? [] : [p.raw] })
            .select('id, name, area, aliases').single();
          if (made) towers = [...towers, made as Tower];
        }
      }
    }
  }
  let placed = 0;
  for (const u of units) {
    const t = matchTower(u.building as string, towers);
    const layout = (u.layout as string | null) ?? layoutOf(u.unit_no as string);
    if (!t && !layout) continue;
    await db.from('units').update({ ...(t ? { tower_id: t.id } : {}), ...(layout ? { layout } : {}) }).eq('id', u.id);
    if (t) placed++;
  }
  return placed;
}
