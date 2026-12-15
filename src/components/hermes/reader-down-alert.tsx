'use client';

// Red bar above every page when the WhatsApp reader has been silent for 30+ minutes:
// nothing new is coming in and nothing is going out. Also one desktop notification
// per outage, if notifications are allowed.

import { useEffect, useRef } from 'react';
import { useReaderStatus } from './use-reader-status';

export const READER_ALERT_MS = 30 * 60_000;

export function readerDown(seenAt: string | null, now = Date.now()): boolean {
  return Boolean(seenAt && now - Date.parse(seenAt) > READER_ALERT_MS);
}

function since(seenAt: string): string {
  return new Date(seenAt).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

export function ReaderDownAlert() {
  const { seenAt, linked } = useReaderStatus();
  const down = linked && readerDown(seenAt);
  const told = useRef<string | null>(null);

  useEffect(() => {
    if (!down || !seenAt || told.current === seenAt) return;
    told.current = seenAt;
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification('Hermes: WhatsApp reader is off', { body: `Silent since ${since(seenAt)}. Messages aren't syncing or sending.` });
    }
  }, [down, seenAt]);

  if (!down || !seenAt) return null;
  return (
    <div role="alert" className="mb-4 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
      <strong>WhatsApp reader is off since {since(seenAt)}.</strong> New messages aren&apos;t coming in and nothing is being sent.
      The server restarts it within 5 minutes; if this stays, WhatsApp has unlinked it and it needs the QR re-link.
    </div>
  );
}
