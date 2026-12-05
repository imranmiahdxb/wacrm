#!/usr/bin/env node
// ============================================================
// wacrm MCP server — remote (Streamable HTTP) entry point.
//
// Lets the Claude app (web, desktop, mobile, voice) use the CRM as a
// custom connector by URL. Runs stateless: every POST gets a fresh
// server + transport, so it scales and restarts cleanly.
//
// Auth: the connector URL carries a long random secret,
//   https://mcp.example.com/mcp/<MCP_URL_SECRET>
// compared in constant time. Treat the URL like a password. The
// server calls wacrm with WACRM_API_KEY from its own environment, so
// the API key never leaves the server, and that key's scopes still
// limit what the tools can do.
//
// Env: WACRM_BASE_URL, WACRM_API_KEY, MCP_URL_SECRET (>= 32 chars),
//      PORT (default 8787), WACRM_ENABLE_WRITES (optional).
// ============================================================

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { loadConfig } from './config.js';
import { WacrmClient } from './client.js';
import { registerTools } from './tools/index.js';

const VERSION = '0.1.1-hermes';
const MAX_BODY_BYTES = 1_000_000;

export function secretMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new Error('Request body too large');
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : undefined;
}

function main(): void {
  const config = loadConfig();
  const secret = process.env.MCP_URL_SECRET?.trim() ?? '';
  if (secret.length < 32) {
    throw new Error('MCP_URL_SECRET must be set to a random string of at least 32 characters.');
  }
  const port = Number(process.env.PORT ?? 8787);
  const client = new WacrmClient(config);

  const httpServer = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/health') return send(res, 200, { ok: true });

    const match = url.pathname.match(/^\/mcp\/([^/]+)\/?$/);
    if (!match || !secretMatches(decodeURIComponent(match[1]), secret)) {
      return send(res, 404, { error: 'Not found' });
    }

    // Stateless mode: only POST carries JSON-RPC; GET/DELETE are for sessions.
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' });
      return res.end();
    }

    let body: unknown;
    try {
      body = await readJson(req);
    } catch (err) {
      return send(res, 400, { jsonrpc: '2.0', error: { code: -32700, message: (err as Error).message }, id: null });
    }

    const server = new McpServer({ name: 'wacrm-mcp', version: VERSION });
    registerTools(server, client, config);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      console.error('[mcp-http] request failed:', (err as Error).message);
      if (!res.headersSent) send(res, 500, { jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
    }
  });

  httpServer.listen(port, () => {
    console.error(
      `wacrm MCP (HTTP) v${VERSION} listening on :${port} — instance ${config.baseUrl}` +
        (config.enableWrites ? ', writes on' : ', read-only'),
    );
  });
}

try {
  main();
} catch (err) {
  console.error(`Failed to start wacrm MCP HTTP server: ${(err as Error).message}`);
  process.exit(1);
}
