import { describe, expect, it } from 'vitest';
import { buildCoverPrompt, buildHandback, coverActive, parseCoverDecision } from './cover';

describe('buildCoverPrompt', () => {
  const prompt = buildCoverPrompt({
    operatorName: 'Imran',
    today: '2026-12-07',
    brief: 'Dana (warm owner).\nowner of St Regis 1601.',
    coverNotes: 'Viewing slots free after 4pm today.',
    examples: [{ context: 'is it still available?', reply: "Yes it is, can I show it today?" }],
  });
  it('writes as Imran in first person', () => {
    expect(prompt).toContain('Write in the first person, as Imran');
  });
  it('assesses timing and urgency', () => {
    expect(prompt).toContain('TIMELINES AND URGENCY');
    expect(prompt).toContain('When are you looking to move in?');
  });
  it('keeps the hard limits and honesty rule', () => {
    expect(prompt).toContain('Never agree or negotiate price');
    expect(prompt).toContain('answer honestly');
  });
  it('includes facts, notes and his real examples', () => {
    expect(prompt).toContain('owner of St Regis 1601');
    expect(prompt).toContain('Viewing slots free after 4pm today.');
    expect(prompt).toContain("Imran: Yes it is, can I show it today?");
  });
});

describe('parseCoverDecision', () => {
  it('reads a reply', () => {
    expect(parseCoverDecision('{"reply":"Hi! Yes it is 👍","handoff":false,"handoff_reason":null,"urgent":false}')).toEqual({
      reply: 'Hi! Yes it is 👍', handoff: false, handoff_reason: null, urgent: false,
      temperature: null, callback: null, timeline_note: null,
    });
  });
  it('reads timing and urgency', () => {
    const d = parseCoverDecision(
      '{"reply":"When does the current tenant leave?","handoff":false,"urgent":true,"temperature":"hot","callback":{"kind":"call_on","date":"2026-12-09","time":"11:00"},"timeline_note":"Wants to move in by 1 Jan"}',
    );
    expect(d).toMatchObject({ temperature: 'hot', urgent: true, timeline_note: 'Wants to move in by 1 Jan' });
    expect(d.callback).toEqual({ kind: 'call_on', date: '2026-12-09', time: '11:00' });
    expect(parseCoverDecision('{"reply":"x","temperature":"boiling","callback":{"kind":"call_on","date":"soon"}}')).toMatchObject({
      temperature: null, callback: null,
    });
  });
  it('never sends unreadable output: hands off instead', () => {
    expect(parseCoverDecision('I think you should say yes')).toMatchObject({ reply: null, handoff: true });
    expect(parseCoverDecision('{"reply": broken')).toMatchObject({ reply: null, handoff: true });
  });
});

describe('coverActive', () => {
  it('is on until the end time', () => {
    const now = new Date('2026-12-07T10:00:00Z');
    expect(coverActive('2026-12-07T12:00:00Z', now)).toBe(true);
    expect(coverActive('2026-12-07T09:00:00Z', now)).toBe(false);
    expect(coverActive(null, now)).toBe(false);
  });
});

describe('buildHandback', () => {
  it('lists what needs Imran first', () => {
    const text = buildHandback([
      { action: 'cover.reply', record_id: 'c1', payload: { contact: 'Dana' } },
      { action: 'cover.reply', record_id: 'c2', payload: { contact: 'Keria' } },
      { action: 'cover.handoff', record_id: 'c2', payload: { contact: 'Keria', reason: 'Asked to reduce commission' } },
    ]);
    expect(text).toBe('While you were away: 2 chats, 1 handled.\nNeed you:\n1. Keria: Asked to reduce commission\nHandled:\n- Dana');
  });
  it('shows timelines next to each chat', () => {
    const text = buildHandback([
      { action: 'cover.reply', record_id: 'c1', payload: { contact: 'Dana' } },
      { action: 'cover.followup', record_id: 'c1', payload: { contact: 'Dana', temperature: 'hot', timeline: 'move-in 1 Jan', date: '2026-12-09' } },
    ]);
    expect(text).toContain('- Dana (hot, move-in 1 Jan, follow-up 2026-12-09)');
  });
  it('says when nothing came in', () => {
    expect(buildHandback([])).toContain('no business messages');
  });
});
