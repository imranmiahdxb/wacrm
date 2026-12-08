import { describe, expect, it } from 'vitest';
import { addRule, agentSignature, knowHowText } from './know-how';

describe('agentSignature', () => {
  it('spots agents by their company', () => {
    expect(agentSignature('Samantha | DAMAC Lagoons')).toBe(true);
    expect(agentSignature('Danielle Wicks - White & Co')).toBe(true);
    expect(agentSignature('Alice Young | White & Co Real Estate')).toBe(true);
    expect(agentSignature('Omar Betterhomes Properties')).toBe(true);
  });
  it('leaves people alone', () => {
    expect(agentSignature('Dina')).toBe(false);
    expect(agentSignature('Mary-Jane Smith')).toBe(false);
    expect(agentSignature('Ahmed - Burj Crown 2304')).toBe(false);
    expect(agentSignature(null)).toBe(false);
  });
});

describe('addRule', () => {
  it('puts new first, drops near-duplicates, caps', () => {
    const a = addRule(null, '- Agents ask for units for their clients.');
    expect(a).toBe('Agents ask for units for their clients.');
    const b = addRule(a, 'Owners rejecting offers are the owner side.');
    expect(b.split('\n')[0]).toBe('Owners rejecting offers are the owner side.');
    expect(addRule(b, 'agents ask for units for THEIR clients').split('\n')).toHaveLength(2);
    let many = '';
    for (let i = 0; i < 50; i++) many = addRule(many, `rule number ${i} about thing${i}`);
    expect(many.split('\n')).toHaveLength(40);
  });
});

describe('knowHowText', () => {
  it('includes built-ins, learnt and his own rules', () => {
    const t = knowHowText('Imran', 'Never chase on Fridays', 'Rule A');
    expect(t).toContain('AGENT');
    expect(t).toContain('- Rule A');
    expect(t).toContain('Never chase on Fridays');
  });
});

import { heAsked } from './lead-intel';
describe('heAsked', () => {
  const chat = [
    { sender_type: 'agent', content_text: 'Hi Sam, do you have any single row in Costa Brava? Single row is a must' },
    { sender_type: 'customer', content_text: 'Hi Imran, I have 2 bed unit in tower B' },
  ];
  it('true only for his own words', () => {
    expect(heAsked('do you have any single row in Costa Brava?', chat)).toBe(true);
    expect(heAsked('Hi Imran, I have 2 bed unit in tower B', chat)).toBe(false);
    expect(heAsked(null, chat)).toBe(false);
  });
});
