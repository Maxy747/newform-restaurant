import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clientAddress, publicDbMessage, GENERIC_ERROR } from '../supabase/functions/_shared/security.js';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');

test('a made-up x-forwarded-for cannot change the guest rate-limit bucket', () => {
  const from = forwarded => clientAddress(new Headers({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': forwarded }));
  assert.equal(from('1.1.1.1, 203.0.113.7'), '203.0.113.7');
  assert.equal(from('2.2.2.2, 203.0.113.7'), '203.0.113.7');
  assert.equal(clientAddress(new Headers({ 'x-forwarded-for': '198.51.100.4, 10.0.0.1' })), '198.51.100.4');
  assert.equal(clientAddress(new Headers()), 'anonymous');
});

test('callers see messages written for them, never raw database errors', () => {
  assert.equal(publicDbMessage({ code: 'P0001', message: 'Order not found' }), 'Order not found');
  assert.equal(publicDbMessage({ code: '42703', message: 'column orders.secret does not exist' }), GENERIC_ERROR);
  assert.equal(publicDbMessage({ message: 'connection reset' }), GENERIC_ERROR);
});

test('admin and invoice pages only run their own scripts', () => {
  for (const page of ['admin.html', 'invoice.html']) {
    const html = read(page);
    const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] || '';
    assert.match(policy, /script-src 'self';/, page);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/, `${page} has no inline script`);
    assert.doesNotMatch(html, /\son[a-z]+="/, `${page} has no inline handler`);
  }
});

test('icons are served from this site', () => {
  for (const page of ['index.html', 'admin.html']) assert.doesNotMatch(read(page), /cdnjs/);
});
