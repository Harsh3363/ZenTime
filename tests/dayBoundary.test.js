import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDateKey,
  splitIntervalByLocalDay,
} from '../utils/dayBoundary.js';

test('getDateKey uses local calendar day format', () => {
  const localDate = new Date(2026, 4, 10, 0, 5, 0, 0);
  assert.equal(getDateKey(localDate), '2026-05-10');
});

test('splitIntervalByLocalDay splits usage at local midnight', () => {
  const start = new Date(2026, 4, 10, 23, 59, 30, 0).getTime();
  const end = new Date(2026, 4, 11, 0, 0, 30, 0).getTime();
  const chunks = splitIntervalByLocalDay(start, end);

  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].dateKey, '2026-05-10');
  assert.equal(chunks[0].seconds, 30);
  assert.equal(chunks[1].dateKey, '2026-05-11');
  assert.equal(chunks[1].seconds, 30);
});
