import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { groupDays } from '../deploy/vercel/public/variants.mjs';

const publicRoot = new URL('../deploy/vercel/public/', import.meta.url);

test('comparison links open each of the five workspaces directly', async () => {
  const html = await readFile(new URL('designs.html', publicRoot), 'utf8');
  const links = Array.from(html.matchAll(/href="\/\?design=([a-z]+)"/g), match => match[1]);
  assert.deepEqual(links, ['editorial', 'archive', 'studio', 'garden', 'poster']);
});

test('every day stays reachable, in its original order, for each campaign length', () => {
  for (let length = 1; length <= 14; length++) {
    const days = Array.from({ length }, (_, index) => ({ day: index + 1 }));
    const groups = groupDays(days);
    assert.deepEqual(groups.flatMap(group => group.days), days);
    assert.ok(groups.every(group => group.days.length));
    assert.equal(groups[0].label, 'Начало');
    if (length > 1) assert.equal(groups.at(-1).label, 'Финал');
  }
  assert.deepEqual(groupDays([]), []);
});
