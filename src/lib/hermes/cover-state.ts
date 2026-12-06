/** Is cover mode on right now? */
export function coverActive(coverUntil: string | null, now = new Date()): boolean {
  return Boolean(coverUntil && Date.parse(coverUntil) > now.getTime());
}

/** Today at the end of his reply hours, in his time zone (at least an hour away). */
export function endOfReplyDay(tz: string, end: string, now = new Date()): Date {
  const local = new Date(now.toLocaleString('en-US', { timeZone: tz }));
  const [h, m] = end.split(':').map(Number);
  const target = new Date(local);
  target.setHours(Number.isFinite(h) ? h : 22, Number.isFinite(m) ? m : 0, 0, 0);
  return new Date(now.getTime() + Math.max(target.getTime() - local.getTime(), 3600_000));
}
