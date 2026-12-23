import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitNote } from '../src/lib/format.js';

test('separa a palavra da nota que explica o sentido', () => {
  assert.deepEqual(splitNote('Cruzeiro (time)'), { word: 'Cruzeiro', note: '(time)' });
  assert.deepEqual(splitNote('Pão de queijo'), { word: 'Pão de queijo', note: '' });
  assert.deepEqual(splitNote('99 (app)'), { word: '99', note: '(app)' });
  assert.deepEqual(splitNote(null), { word: '', note: '' });
});
