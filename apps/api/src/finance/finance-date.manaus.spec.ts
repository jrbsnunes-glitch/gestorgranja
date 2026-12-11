import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { localDateKey, storedDateKey } from './finance-date.util';

/**
 * Antes: localDateKey usava getFullYear/getMonth/getDate, o relógio do processo.
 * Num servidor UTC, 21h em Manaus (UTC−4) já é o dia seguinte.
 */
function diaDoRelogioUtc(d: Date): string {
  return d.toISOString().slice(0, 10);
}

describe('fuso do financeiro', () => {
  it('21h em Manaus continua no dia 10; o relógio UTC cairia no dia 11', () => {
    const instant = new Date('2026-12-11T01:00:00.000Z');
    const antes = diaDoRelogioUtc(instant);
    const depois = localDateKey(instant);
    assert.equal(antes, '2026-12-11');
    assert.equal(depois, '2026-12-10');
  });

  it('vencimento gravado como data civil não recua para o dia anterior', () => {
    const due = new Date('2026-12-10T00:00:00.000Z');
    assert.equal(storedDateKey(due), '2026-12-10');
    assert.equal(diaDoRelogioUtc(due), '2026-12-10');
  });
});
