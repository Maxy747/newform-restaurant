import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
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

test('the customer page limits where code comes from and where data goes', () => {
  const policy = read('index.html').match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] || '';
  const rule = name => policy.split('; ').find(part => part.startsWith(name + ' '));
  assert.equal(rule('object-src'), "object-src 'none'");
  assert.equal(rule('base-uri'), "base-uri 'self'");
  assert.doesNotMatch(rule('script-src'), /https:(\s|$)|\*|unsafe-eval/);
  assert.doesNotMatch(rule('connect-src'), /https:(\s|$)/);
});

test('the admin console refuses to run inside another page', () => {
  assert.match(read('admin.js'), /^import '\.\/frame-guard\.js';/);
});

test('visitors and customers hold no TRUNCATE, REFERENCES or TRIGGER rights', async () => {
  const db = new PGlite();
  const names = ['menu_items', 'order_signals', 'orders', 'profiles', 'restaurant_roles', 'site_owners'];
  try {
    await db.exec(`create role anon; create role authenticated; ${names.map(name => `create table public.${name}(id int); grant all on public.${name} to anon, authenticated;`).join(' ')}`);
    const sql = read('supabase/migrations/20261231060000_revoke_unused_grants.sql');
    await db.exec(sql); await db.exec(sql); // safe to re-run
    const { rows } = await db.query("select table_name, privilege_type from information_schema.role_table_grants where grantee in ('anon','authenticated') and (privilege_type in ('TRUNCATE','REFERENCES','TRIGGER') or (table_name='profiles' and grantee='authenticated' and privilege_type='DELETE'))");
    assert.deepEqual(rows, []);
    assert.equal((await db.query("select has_table_privilege('authenticated','public.menu_items','update') ok")).rows[0].ok, true);
  } finally { await db.close(); }
});

test('icons are served from this site', () => {
  for (const page of ['index.html', 'admin.html']) assert.doesNotMatch(read(page), /cdnjs/);
});
