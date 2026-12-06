/** Is cover mode on right now? */
export function coverActive(coverUntil: string | null, now = new Date()): boolean {
  return Boolean(coverUntil && Date.parse(coverUntil) > now.getTime());
}
