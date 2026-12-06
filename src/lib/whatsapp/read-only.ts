// ============================================================
// Read-only switch. Nothing is ever sent to WhatsApp unless the
// deployment sets WHATSAPP_SENDING=on. Every send, reaction, typing
// indicator and read receipt in meta-api.ts checks this first, so no
// code path (inbox, automations, flows, AI replies, broadcasts, Hermes)
// can send while it is off. Hermes saves drafts instead and the
// operator sends them from his own phone.
// ============================================================

export class ReadOnlyError extends Error {
  constructor() {
    super('Read-only mode: sending is switched off. Send this from your phone.');
    this.name = 'ReadOnlyError';
  }
}

/** True unless the deployment explicitly turned sending on. */
export function isReadOnly(env: Record<string, string | undefined> = process.env): boolean {
  return (env.WHATSAPP_SENDING ?? '').trim().toLowerCase() !== 'on';
}

export function assertSendingAllowed(): void {
  if (isReadOnly()) throw new ReadOnlyError();
}
