import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getFirstSaturdayOfMonth, getRankQueryDate } from '../src/utils/clubBattleUtils.js';

test('rank cycle follows the fourth Saturday and its Sunday, including month boundaries', () => {
  const RealDate = Date;
  const cases = [
    [2026, 11, 17, '2026/11/07', '261129'],
    [2026, 11, 23, '2026/11/07', '261129'],
    [2026, 11, 29, '2026/11/07', '261129'],
    [2026, 11, 30, '2026/12/05', '261227'],
    [2026, 2, 28, '2026/02/07', '260301'],
    [2026, 3, 1, '2026/03/07', '260329'],
    [2026, 10, 24, '2026/10/03', '261025'],
    [2026, 10, 25, '2026/10/03', '261025'],
    [2026, 10, 26, '2026/11/07', '261129'],
    [2026, 12, 28, '2027/01/02', '270124'],
  ];
  try {
    for (const [year, month, day, firstSaturday, rankDate] of cases) {
      globalThis.Date = class extends RealDate {
        constructor(...args) {
          super(...(args.length ? args : [year, month - 1, day, 12]));
        }
      };
      assert.equal(getFirstSaturdayOfMonth(), firstSaturday, `${year}-${month}-${day} island cycle`);
      assert.equal(getRankQueryDate(), rankDate, `${year}-${month}-${day} rank cycle`);
    }
  } finally {
    globalThis.Date = RealDate;
  }
});
