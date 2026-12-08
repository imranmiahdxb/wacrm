import { describe, expect, it } from 'vitest';
import { buildCards, nextStepOf, shortTitle, taskAttention, type TodoTask } from './todo-cards';

const now = Date.parse('2026-12-07T08:00:00Z'); // 12:00 Dubai
const tz = 'Asia/Dubai';
const pavel = { id: 'p', name: 'Pavel', phone: '971500000001', contact_type: 'tenant', temperature: 'hot', ai_summary: 'Who: tenant\nNext step: Confirm viewing time for Burj Crown', lead_info: { budget: '130k', move_in: '2027-01-15' }, conversations: [{ id: 'conv-p' }] };
const jack = { id: 'j', name: 'Jack', phone: '971500000002', contact_type: 'owner', temperature: null, ai_summary: null, lead_info: null, conversations: [] };
const task = (over: Partial<TodoTask>): TodoTask => ({
  id: Math.random().toString(36).slice(2), title: 'x', reason: null, draft_message: null, due_at: '2026-12-10T06:00:00Z',
  priority: 2, type: 'callback', source: 'assistant', contact_id: null, contact: null, ...over,
});

describe('buildCards', () => {
  const tasks = [
    task({ contact_id: 'j', contact: jack, title: 'Follow up with Jack', due_at: '2026-12-20T06:00:00Z' }),
    task({ contact_id: 'p', contact: pavel, title: 'Follow up with Pavel', due_at: '2026-12-09T06:00:00Z' }),
    task({ contact_id: 'p', contact: pavel, type: 'viewing', title: 'Viewing: Burj Crown 2304', due_at: '2026-12-07T13:00:00Z' }),
    task({ contact_id: 'p', contact: pavel, type: 'approval', title: 'Reply to Pavel: confirm availability', due_at: '2026-12-06T19:00:00Z' }),
    task({ title: 'Renew trade licence', due_at: '2026-12-05T06:00:00Z' }),
  ];
  const cards = buildCards(tasks, now, tz);

  it('makes one card per person, plus one per task with no person', () => {
    expect(cards.map((c) => c.name)).toEqual(['Pavel', 'Renew trade licence', 'Jack']);
    expect(cards[0].tasks).toHaveLength(3);
  });
  it('orders a card by its most urgent action and puts "needs you" first inside it', () => {
    expect(cards[0].attention).toBe('needs_you');
    expect(cards[0].tasks[0].type).toBe('approval');
    expect(cards[0].tasks[1].type).toBe('viewing');
    expect(cards[1].attention).toBe('overdue');
    expect(cards[2].attention).toBe('later');
  });
  it('carries the next step, what they want and the chat', () => {
    expect(cards[0].nextStep).toBe('Confirm viewing time for Burj Crown');
    expect(cards[0].wants).toBe('130k · move-in 2027-01-15');
    expect(cards[0].conversationId).toBe('conv-p');
  });
});

describe('taskAttention', () => {
  it('today vs overdue in Dubai time', () => {
    expect(taskAttention({ type: 'call', source: 'user', title: '', due_at: '2026-12-07T03:00:00Z' }, now, tz)).toBe('today');
    expect(taskAttention({ type: 'call', source: 'user', title: '', due_at: '2026-12-06T10:00:00Z' }, now, tz)).toBe('overdue');
  });
});

describe('shortTitle and nextStepOf', () => {
  it('drops the name the card already shows', () => {
    expect(shortTitle('Follow up with Jack Cavanagh', 'Jack Cavanagh', null)).toBe('Follow up');
    expect(shortTitle('Reply to Pavel: confirm availability', 'Pavel', null)).toBe('Reply: confirm availability');
    expect(shortTitle('Follow up 971508774071', null, '971508774071')).toBe('Follow up');
    expect(shortTitle('Reply to Павел: confirm', 'Павел', null)).toBe('Reply: confirm');
  });
  it('reads the Next step line', () => {
    expect(nextStepOf('Who: x\nNext step: Call Tuesday')).toBe('Call Tuesday');
    expect(nextStepOf('Who: x')).toBeNull();
  });
});

import { actionLine, saidLine, waLink } from './todo-cards';
describe('today helpers', () => {
  it('actionLine drops the name, emoji and Reply prefix', () => {
    expect(actionLine('Reply to Tee: 🔥Ask for rent, size, photos, and availability now.', 'Tee', null)).toBe('Ask for rent, size, photos, and availability now.');
    expect(actionLine('Chase Danielle for single row villa', 'Danielle', null)).toBe('Chase for single row villa');
  });
  it('promises read as your own words', () => {
    expect(actionLine("You told Lisa Koller you'd send La Mer options", 'Lisa Koller', null)).toBe("🤝 You said you'd send La Mer options");
  });
  it('saidLine explains media', () => {
    expect(saidLine('They said: [message]')).toBe('They said: (a photo, file or voice note: open the chat)');
    expect(saidLine(null)).toBeNull();
  });
  it('waLink prefills the draft', () => {
    expect(waLink('+971 50 123 4567', 'Hi there')).toBe('https://wa.me/971501234567?text=Hi%20there');
    expect(waLink('123', 'x')).toBeNull();
  });
});
