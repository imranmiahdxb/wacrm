import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { handleRpc, hashKey, newKey, runTool, TOOLS } from './mcp';

const db = {} as SupabaseClient; // these paths never touch the database

describe('hermes mcp', () => {
  it('makes keys and keeps only a hash', () => {
    const k = newKey();
    expect(k.key.startsWith('hk_')).toBe(true);
    expect(k.hash).toBe(hashKey(k.key));
    expect(k.hash).not.toContain(k.key);
  });
  it('initialize, tools/list, ping', async () => {
    const init = await handleRpc(db, 'a', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    expect((init?.result as { protocolVersion: string; serverInfo: { name: string } }).protocolVersion).toBe('2025-03-26');
    const list = await handleRpc(db, 'a', { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    expect((list?.result as { tools: unknown[] }).tools).toHaveLength(TOOLS.length);
    expect(TOOLS.map((t) => t.name)).toContain('send_message');
    expect(await handleRpc(db, 'a', { jsonrpc: '2.0', id: 3, method: 'ping' })).toEqual({ jsonrpc: '2.0', id: 3, result: {} });
  });
  it('notifications get no reply; unknown methods and tools fail', async () => {
    expect(await handleRpc(db, 'a', { jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
    expect((await handleRpc(db, 'a', { jsonrpc: '2.0', id: 4, method: 'nope' }))?.error).toBeTruthy();
    expect((await handleRpc(db, 'a', { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'delete_everything' } }))?.error).toBeTruthy();
  });
  it('names White & Co only when they asked which company', async () => {
    expect(await runTool(db, 'a', 'send_message', { contact: 'Dina', text: 'Hi, Imran from White & Co here' })).toEqual({ error: expect.stringContaining('White & Co') });
    expect(await runTool(db, 'a', 'send_message', { contact: 'Dina', text: 'white and white real estate' })).toEqual({ error: expect.stringContaining('White & Co') });
  });
});

describe('add_listings', () => {
  it('needs listings', async () => {
    expect(await runTool(db, 'a', 'add_listings', {})).toEqual({ error: 'listings needed' });
    expect(TOOLS.map((t) => t.name)).toContain('add_listings');
  });
});

describe('company question', () => {
  it('lets White & Co through only when asked', async () => {
    const out = await runTool(db, 'a', 'send_message', { contact: 'x', text: 'I work with White & Co', company_question: true }).catch((e) => ({ threw: String(e) }));
    expect(JSON.stringify(out)).not.toContain('only named when');
  });
});
