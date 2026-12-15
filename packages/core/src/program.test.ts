import { describe, expect, it } from 'vitest';
import { parseCsv, parseDay, parsePlan, parseSlotCell, parseStructure, parseTimeRange, slotDates, slotMs, weekStart } from './program';

describe('dátumy semestra', () => {
  it('týždeň 1 začína v pondelok týždňa, v ktorom je začiatok semestra', () => {
    expect(weekStart('2026-09-16', 1)).toBe('2026-09-14'); // streda → pondelok
    expect(weekStart('2026-09-14', 2)).toBe('2026-09-21');
    expect(weekStart('2026-09-20', 1)).toBe('2026-09-14'); // nedeľa patrí do predchádzajúceho pondelka
  });
  it('dátumy slotu pre rozsah týždňov 2 až 13', () => {
    const d = slotDates('2026-09-14', 2, 13, 3);
    expect(d).toHaveLength(12);
    expect(d[0]).toEqual({ week: 2, date: '2026-09-23' });
    expect(d[11]).toEqual({ week: 13, date: '2026-12-09' });
  });
  it('prechod na zimný čas nepoškodí dátumy a čas slotu', () => {
    const d = slotDates('2026-10-19', 1, 2, 7); // nedeľa 25. 10. je deň zmeny času
    expect(d.map((x) => x.date)).toEqual(['2026-10-25', '2026-11-01']);
    expect(new Date(slotMs('2026-10-25', 18 * 60)).getHours()).toBe(18);
  });
});

describe('CSV', () => {
  it('rozpozná bodkočiarku, úvodzovky a zalomenia v bunke', () => {
    expect(parseCsv('a;b;c\r\n1;"x;y";"riadok\nnový"\r\n')).toEqual([['a', 'b', 'c'], ['1', 'x;y', 'riadok\nnový']]);
  });
  it('rozpozná čiarku a tabulátor, vynechá prázdne riadky a BOM', () => {
    expect(parseCsv('﻿a,b\n\n1,"2 ""q"""\n')).toEqual([['a', 'b'], ['1', '2 "q"']]);
    expect(parseCsv('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']]);
  });
});

describe('prvky štruktúry', () => {
  it('dni a časy', () => {
    expect([parseDay('Po'), parseDay('Utorok'), parseDay('St'), parseDay('Št'), parseDay('Štvrtok'), parseDay('Pi'), parseDay('So'), parseDay('Nedeľa'), parseDay('x')]).toEqual([1, 2, 3, 4, 4, 5, 6, 7, null]);
    expect(parseTimeRange('11:00')).toEqual({ startMin: 660, endMin: null });
    expect(parseTimeRange('18:00-19:00')).toEqual({ startMin: 1080, endMin: 1140 });
    expect(parseTimeRange('00:00 – 02:30')).toEqual({ startMin: 0, endMin: 150 });
    expect(parseTimeRange('23:00-01:00')).toEqual({ startMin: 1380, endMin: 1500 });
    expect(parseTimeRange('hmm')).toBeNull();
  });
  it('bunky s reláciou a moderátormi', () => {
    expect(parseSlotCell('Ranná káva (Anna, Peter)')).toEqual({ show: 'Ranná káva', hosts: ['Anna', 'Peter'], automat: false });
    expect(parseSlotCell('Rock hodina: Jano + Mara')).toEqual({ show: 'Rock hodina', hosts: ['Jano', 'Mara'], automat: false });
    expect(parseSlotCell('Automat (Jana)')).toEqual({ show: 'Automat', hosts: ['Jana'], automat: true });
    expect(parseSlotCell('Len názov')).toEqual({ show: 'Len názov', hosts: [], automat: false });
    expect(parseSlotCell('  ')).toBeNull();
    expect(parseSlotCell('-')).toBeNull();
  });
  it('celá tabuľka štruktúry', () => {
    const rows = parseCsv('Čas;Po;Ut;Št\n11:00;Obed (Anna);;Automat (Jana)\n18:00-19:00;;Večer (Peter, Mara);\nzle;x;x;x');
    const r = parseStructure(rows);
    expect(r.slots).toHaveLength(3);
    expect(r.slots[0]).toMatchObject({ day: 1, startMin: 660, cell: { show: 'Obed', hosts: ['Anna'] } });
    expect(r.slots[1]).toMatchObject({ day: 4, cell: { automat: true } });
    expect(r.problems).toHaveLength(1);
    expect(parseStructure(parseCsv('A;B\n1;2')).problems[0]).toContain('dní');
  });
});

describe('plán vysielania', () => {
  it('záskok, záznam, zrušenie a rôzne formáty dátumu', () => {
    const csv = 'Dátum;Čas;Relácia;Moderátori;Poznámka\n7.9.2026;18:00-19:00;Večer;Peter, Mara;\n2026-09-08;11:00;Obed;Anna;záskok: Jano\n09.09.2026;11:00;Obed;Anna;Záznam\n10.9.2026;11:00;Obed;Anna;zrušené\nzle;;;;';
    const r = parsePlan(parseCsv(csv));
    expect(r.entries.map((e) => [e.date, e.status, e.substitute])).toEqual([
      ['2026-09-07', 'normal', ''], ['2026-09-08', 'substitute', 'Jano'], ['2026-09-09', 'recorded', ''], ['2026-09-10', 'cancelled', ''],
    ]);
    expect(r.entries[0]?.hosts).toEqual(['Peter', 'Mara']);
    expect(r.problems).toHaveLength(1);
    expect(parsePlan(parseCsv('A;B\n1;2')).problems[0]).toContain('Chýba');
  });
});
