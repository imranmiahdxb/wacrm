import { describe, expect, it } from 'vitest';
import { layoutOf, matchTower, normTower, parsePlacements } from './towers';

const T = [
  { id: '1', name: 'Boulevard Crescent', area: 'Downtown Dubai', aliases: ['Cresent', 'The Crescent'] },
  { id: '2', name: 'St. Regis Residences', area: 'Downtown Dubai', aliases: ['St Regis Downtown', 'St. Regis Dubai', 'Regis'] },
  { id: '3', name: 'Burj Vista 1', area: 'Downtown Dubai', aliases: [] },
  { id: '4', name: 'Vida Residence Downtown', area: 'Downtown Dubai', aliases: ['Vida Downtown Residences'] },
];

describe('towers', () => {
  it('normalises spellings', () => {
    expect(normTower('Burj Vista Tower 1')).toBe(normTower('Burj Vista 1'));
    expect(normTower('St. Regis Residences')).toBe(normTower('St Regis'));
    expect(normTower('Act Two Tower 1')).toBe('act 2 1');
  });
  it('matches names and aliases', () => {
    expect(matchTower('The Crescent', T)?.id).toBe('1');
    expect(matchTower('Burj Vista Tower 1', T)?.id).toBe('3');
    expect(matchTower('Vida Downtown Residence', T)?.id).toBe('4');
    expect(matchTower('St Regis Financial', T)).toBeNull();
  });
  it('spots layouts posing as unit numbers', () => {
    expect(layoutOf('06 Layout')).toBe('06 Layout');
    expect(layoutOf('03 series')).toBe('03 series');
    expect(layoutOf('back facing')).toBe('back facing');
    expect(layoutOf('1601')).toBeNull();
    expect(layoutOf('A-207')).toBeNull();
  });
  it('parses placements and rejects made-up areas', () => {
    const r = parsePlacements('x [{"raw":"Cresent","tower":"Boulevard Crescent","area":"Downtown Dubai"},{"raw":"Foo","tower":"Foo","area":"Mars"}]');
    expect(r).toEqual([{ raw: 'Cresent', tower: 'Boulevard Crescent', area: 'Downtown Dubai' }, { raw: 'Foo', tower: 'Foo', area: 'Other' }]);
  });
});
