import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitWays } from '../src/paybacks.js';

test('splitWays: recognises a full payback and even splits', () => {
  assert.equal(splitWays(300, 300), 1);
  assert.equal(splitWays(300, 600), 2);
  assert.equal(splitWays(300, 900), 3);
  // Friends round their share: 847 kr split two ways is 423.50.
  assert.equal(splitWays(420, 847), 2);
  assert.equal(splitWays(424, 847), 2);
  // A small amount near the full price still counts as the full amount.
  assert.equal(splitWays(99, 100), 1);
});

test('splitWays: no match for amounts that are not a share', () => {
  assert.equal(splitWays(450, 847), null);
  assert.equal(splitWays(700, 600), null);
  assert.equal(splitWays(0, 600), null);
  assert.equal(splitWays(300, 0), null);
});
