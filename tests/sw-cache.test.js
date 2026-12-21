import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { renderServiceWorker } from '../offline-manifest.js';

// Runs the service worker's activate step against a fake Cache Storage and returns what is left.
async function activate(source, existing, href = 'https://example.test/newform-restaurant/sw.js') {
  const names = new Set(existing);
  const handlers = {};
  const self = { location: { href, origin: new URL(href).origin }, addEventListener: (type, fn) => { handlers[type] = fn; }, skipWaiting() {}, clients: { claim: async () => {} } };
  const caches = { keys: async () => [...names], delete: async key => names.delete(key), open: async () => ({}), match: async () => undefined };
  vm.runInNewContext(source, { self, caches, URL, Response, fetch: async () => { throw new Error('offline'); }, console });
  let work;
  handlers.activate({ waitUntil: promise => { work = promise; } });
  await work;
  return [...names].sort();
}

const template = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const built = renderServiceWorker(template, { version: 'abcdef012345', groups: { site: [], admin: [], invoice: [] } });

test('modern worker clears only its own old caches and leaves the classic site\'s cache', async () => {
  const left = await activate(built, ['newform-abcdef012345', 'newform-runtime-abcdef012345', 'newform-0123456789ab', 'newform-runtime-0123456789ab', 'newform-dev', 'newform-runtime-dev', 'newform-v1', 'newform-v3', 'newform-v5-light', 'newform-v4-oms', 'someone-else']);
  assert.deepEqual(left, ['newform-abcdef012345', 'newform-runtime-abcdef012345', 'newform-v4-oms', 'someone-else']);
});

test('dev worker keeps its own dev caches and the classic cache', async () => {
  const left = await activate(template, ['newform-dev', 'newform-runtime-dev', 'newform-abcdef012345', 'newform-v4-oms']);
  assert.deepEqual(left, ['newform-dev', 'newform-runtime-dev', 'newform-v4-oms']);
});
