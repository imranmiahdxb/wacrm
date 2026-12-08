import { describe, expect, it } from 'vitest';
import { buildPlaybookPrompt, needsPlaybook, statsBlock } from './playbook';

describe('playbook', () => {
  it('relearns weekly', () => {
    const now = new Date('2026-12-08T06:00:00Z');
    expect(needsPlaybook(null, now)).toBe(true);
    expect(needsPlaybook('2026-12-05T06:00:00Z', now)).toBe(false);
    expect(needsPlaybook('2026-11-30T06:00:00Z', now)).toBe(true);
  });
  it('asks for his process and where things slip, without client details', () => {
    const p = buildPlaybookPrompt('Imran');
    expect(p).toContain('An owner offers a unit');
    expect(p).toContain('Where things slip');
    expect(p).toContain('no names, numbers or addresses of clients');
    expect(statsBlock({ dealsWon: 2, dealsLost: 1, openDeals: 9, jobsDone30d: 120, jobsExpired30d: 30, listingsLive30d: 3 })).toContain('deals won 2');
  });
});
