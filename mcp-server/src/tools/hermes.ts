// ============================================================
// Hermes tools — the "one next action" workflow for a broker.
//
// Reads (always on): get_next_action, get_contact_brief, list_tasks.
// Writes (WACRM_ENABLE_WRITES): log_call_notes, create_task,
// update_task, set_cover_mode, refresh_client_notes, redraft_reply,
// send_draft. send_draft (and send_message) send as Imran through
// his Mac reader, under the CRM's number-safety rules.
// ============================================================

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { WacrmClient } from '../client.js';
import { handle, jsonResult } from './shared.js';

const READ_ONLY = { readOnlyHint: true, openWorldHint: true } as const;
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

const callbackSchema = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('tenant_leaving'), leaveDate: DATE.describe('Date the tenant moves out.') }),
    z.object({ kind: z.literal('renewed'), tenancyEndDate: DATE.optional().describe('End of the renewed tenancy, if known.') }),
    z.object({ kind: z.literal('selling_later'), saleDate: DATE.describe('Roughly when they plan to sell.') }),
    z.object({
      kind: z.literal('call_on'),
      date: DATE.describe('The date they asked to be called.'),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().describe('HH:mm, if they gave a time.'),
    }),
    z.object({ kind: z.literal('tenancy_end'), tenancyEndDate: DATE.describe('Current tenancy end date.') }),
    z.object({ kind: z.literal('no_clear_answer'), temperature: z.enum(['hot', 'warm', 'nurture', 'cold']) }),
  ])
  .describe(
    'What the contact said about timing. The CRM turns it into a dated follow-up with lead time (e.g. tenant leaving 1 Mar → call ~4 weeks before).',
  );

export function registerHermesReadTools(server: McpServer, client: WacrmClient): void {
  server.registerTool(
    'get_next_action',
    {
      title: 'Next action',
      description:
        'Get the ONE thing the broker should do now: the top open task (due first, then priority, then time) with a short brief on the contact, plus how many tasks are due. Use this to run a prospecting session one call at a time; never read out the whole list.',
      inputSchema: {},
      annotations: { ...READ_ONLY, title: 'Next action' },
    },
    handle(async () => jsonResult(await client.nextAction())),
  );

  server.registerTool(
    'get_contact_brief',
    {
      title: 'Contact brief',
      description:
        "Pre-call brief for a contact: who they are, their units, key points from the last call (price, timeline, concerns), what the broker promised, and the goal of the next step. Call before every call and read it out in 3-4 short sentences.",
      inputSchema: { contact_id: z.string().describe('Contact id (UUID).') },
      annotations: { ...READ_ONLY, title: 'Contact brief' },
    },
    handle(async ({ contact_id }) => jsonResult(await client.contactBrief(contact_id))),
  );

  server.registerTool(
    'list_tasks',
    {
      title: 'List tasks',
      description: 'List tasks, newest first. Defaults to open tasks. Filter by contact or by due_before (ISO timestamp).',
      inputSchema: {
        status: z.enum(['open', 'done', 'snoozed', 'cancelled']).optional(),
        contact_id: z.string().optional(),
        due_before: z.string().optional().describe('ISO 8601 timestamp.'),
        limit: z.number().int().min(1).max(100).optional(),
        cursor: z.string().optional(),
      },
      annotations: { ...READ_ONLY, title: 'List tasks' },
    },
    handle(async (args) => jsonResult(await client.listTasks(args))),
  );
}

export function registerHermesWriteTools(server: McpServer, client: WacrmClient): void {
  server.registerTool(
    'log_call_notes',
    {
      title: 'Log call notes',
      description:
        "After a call, save its key points on the contact and book the follow-up in one step. Store key points only, never a full transcript. Read the saved points back to the broker in one sentence. If the notes don't say when to follow up, ask the broker once before calling this.",
      inputSchema: {
        contact_id: z.string().describe('Contact id (UUID).'),
        consent: z
          .enum(['announced', 'refused', 'debrief_only'])
          .describe("'announced' if the client was told the call was recorded for notes; 'debrief_only' if these are the broker's own notes."),
        channel: z.enum(['phone', 'whatsapp_call', 'in_person']).optional(),
        summary: z.string().max(2000).optional().describe('One or two sentences.'),
        key_points: z
          .object({
            motivation: z.string().optional(),
            budget_or_price: z.string().optional(),
            timeline: z.string().optional(),
            objections: z.string().optional(),
            promises_made: z.string().optional(),
            next_step: z.string().optional(),
          })
          .optional(),
        callback: callbackSchema.optional(),
        complete_task_id: z.string().optional().describe('The open task this call answers, to mark it done.'),
      },
      annotations: { title: 'Log call notes', readOnlyHint: false, openWorldHint: true },
    },
    handle(async (args) => jsonResult(await client.logCall(args))),
  );

  server.registerTool(
    'create_task',
    {
      title: 'Create task',
      description: 'Create a dated task (call, whatsapp, chase, viewing, paperwork, callback, approval, nudge), optionally linked to a contact.',
      inputSchema: {
        type: z.enum(['call', 'whatsapp', 'chase', 'viewing', 'paperwork', 'callback', 'approval', 'nudge']),
        title: z.string().max(300),
        due_at: z.string().describe('ISO 8601 timestamp, e.g. 2026-12-08T06:00:00Z (10:00 Dubai).'),
        contact_id: z.string().optional(),
        reason: z.string().optional(),
        priority: z.number().int().min(1).max(3).optional().describe('1 = highest.'),
        playbook: z.enum(['leasing', 'sales']).optional(),
      },
      annotations: { title: 'Create task', readOnlyHint: false, openWorldHint: true },
    },
    handle(async (args) => jsonResult(await client.createTask(args))),
  );

  server.registerTool(
    'update_task',
    {
      title: 'Update task',
      description: "Mark a task done or cancelled, or snooze it to a new time ({status:'snoozed', due_at}).",
      inputSchema: {
        task_id: z.string(),
        status: z.enum(['done', 'cancelled', 'snoozed']).optional(),
        due_at: z.string().optional().describe('New ISO 8601 time; required when snoozing.'),
        title: z.string().optional(),
      },
      annotations: { title: 'Update task', readOnlyHint: false, openWorldHint: true },
    },
    handle(async ({ task_id, ...body }) => jsonResult(await client.updateTask(task_id, body))),
  );
}

export function registerHermesControlTools(server: McpServer, client: WacrmClient): void {
  server.registerTool(
    'get_assistant_status',
    {
      title: 'Assistant status',
      description:
        "Is cover mode on and until when, may cover mode reply on its own, are reply drafts on, is Imran's Mac reader online (needed for any sending), his reply hours, and the replies waiting to go out.",
      inputSchema: {},
      annotations: { ...READ_ONLY, title: 'Assistant status' },
    },
    handle(async () => jsonResult(await client.assistantStatus())),
  );

  server.registerTool(
    'get_send_list',
    {
      title: 'Send list',
      description:
        'The Send list: questions the CRM has for Imran (e.g. "Who is X?"), WhatsApp reply drafts, follow-ups and prospecting (ended leases and referrals), each with contact, reason and draft text. Work through it with him, or send drafts he approves with send_draft.',
      inputSchema: {},
      annotations: { ...READ_ONLY, title: 'Send list' },
    },
    handle(async () => jsonResult(await client.sendList())),
  );

  server.registerTool(
    'set_cover_mode',
    {
      title: 'Cover mode and sending switch',
      description:
        'Turn cover mode on ("today", or a number of minutes) or "off"; flip whether cover mode may reply on its own at his human pace (cover_can_send); turn reply drafts on or off; or cancel cover replies not sent yet (cancel_waiting). Only change what Imran asked for.',
      inputSchema: {
        cover: z.union([z.enum(['off', 'today']), z.number().int().min(15).max(1440)]).optional()
          .describe('"off", "today" (until the end of his reply hours) or minutes, e.g. 60.'),
        cover_can_send: z.boolean().optional().describe('true = cover mode replies on its own; false = drafts only.'),
        draft_replies: z.boolean().optional().describe('Draft replies to pipeline clients when not covering.'),
        cancel_waiting: z.boolean().optional().describe('Cancel cover replies that have not been sent yet.'),
      },
      annotations: { title: 'Cover mode and sending switch', readOnlyHint: false, openWorldHint: true },
    },
    handle(async (args) => jsonResult(await client.updateAssistant(args))),
  );

  server.registerTool(
    'refresh_client_notes',
    {
      title: 'Refresh client notes',
      description: "Rewrite a client's AI notes (who, property, wants, price, timeline, agreed, open points, next step) from the whole WhatsApp chat now.",
      inputSchema: { contact_id: z.string().describe('Contact id (UUID).') },
      annotations: { title: 'Refresh client notes', readOnlyHint: false, openWorldHint: true },
    },
    handle(async ({ contact_id }) => jsonResult(await client.refreshNotes(contact_id))),
  );

  server.registerTool(
    'redraft_reply',
    {
      title: 'Redraft reply',
      description: 'Write the WhatsApp reply draft for a client again, in Imran\'s voice, reading the whole chat. Nothing is sent.',
      inputSchema: { contact_id: z.string().describe('Contact id (UUID).') },
      annotations: { title: 'Redraft reply', readOnlyHint: false, openWorldHint: true },
    },
    handle(async ({ contact_id }) => jsonResult(await client.redraft(contact_id))),
  );

  server.registerTool(
    'send_draft',
    {
      title: 'Send a draft as Imran',
      description:
        "Send a Send-list item's draft (or your edited text) to the client from Imran's own WhatsApp, through his Mac reader, then close the item. Only to people who have messaged him before, never do-not-contact, max 20 an hour and 60 a day. Read the text back to Imran and get his OK first unless he has told you to send without asking.",
      inputSchema: {
        task_id: z.string().describe('task_id from get_send_list.'),
        phone: z.string().describe('The item\'s phone, digits or E.164.'),
        text: z.string().min(1).max(1500).describe('The exact message to send.'),
      },
      annotations: { title: 'Send a draft as Imran', readOnlyHint: false, openWorldHint: true },
    },
    handle(async ({ task_id, phone, text }) => {
      const to = phone.startsWith('+') ? phone : `+${phone.replace(/\D/g, '')}`;
      const sent = await client.sendMessage({ to, type: 'text', text });
      await client.updateTask(task_id, { status: 'done' });
      return jsonResult(sent);
    }),
  );
}
