import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { needsSecondStep } from '../supabase/functions/_shared/security.js';
import { customerPhone } from '../supabase/functions/_shared/phone.js';
import { tightenPolicy, inlineScriptHashes } from '../page-security.js';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const token = claims => ['x', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'y'].join('.');

test('a login with an authenticator app counts only after its code', () => {
  const on = { factors: [{ status: 'verified' }] };
  assert.equal(needsSecondStep(on, token({ aal: 'aal1' })), true);
  assert.equal(needsSecondStep(on, token({})), true);
  assert.equal(needsSecondStep(on, 'not-a-token'), true);
  assert.equal(needsSecondStep(on, token({ aal: 'aal2', name: 'റസ്റ്റോറന്റ്' })), false);
  assert.equal(needsSecondStep({ factors: [{ status: 'unverified' }] }, token({ aal: 'aal1' })), false);
  assert.equal(needsSecondStep({}, token({ aal: 'aal1' })), false);
});

test('the server drops staff and owner access until the code is entered', () => {
  const api = read('supabase/functions/oms-api/index.ts');
  assert.match(api, /secondStep=needsSecondStep\(data\.user,auth\);\s*role=secondStep\?'customer':/);
  assert.match(api, /const owner=userId&&!secondStep\?/);
});

test('menu and photo edits in the database need the code too', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
      create table auth.mfa_factors(user_id uuid, status text);
      create function auth.uid() returns uuid language sql stable as $$select '11111111-1111-4111-8111-111111111111'::uuid$$;
      create function auth.jwt() returns jsonb language sql stable as $$select nullif(current_setting('test.jwt',true),'')::jsonb$$;
      create function public.oms_actor_can(uuid,text) returns boolean language sql as $$select $2='menu'$$;`);
    await db.exec(await readFile(new URL('../supabase/migrations/20261231090000_two_step_login.sql', import.meta.url), 'utf8'));
    const can = async (aal, cap = 'menu') => {
      await db.query("select set_config('test.jwt',$1,false)", [aal ? JSON.stringify({ aal }) : '']);
      return (await db.query('select public.oms_i_can($1) ok', [cap])).rows[0].ok;
    };
    assert.equal(await can('aal1'), true); // no authenticator app: nothing changes
    await db.exec("insert into auth.mfa_factors values('11111111-1111-4111-8111-111111111111','unverified')");
    assert.equal(await can('aal1'), true);
    await db.exec("update auth.mfa_factors set status='verified'");
    assert.equal(await can('aal1'), false);
    assert.equal(await can(null), false);
    assert.equal(await can('aal2'), true);
    assert.equal(await can('aal2', 'design'), false);
  } finally { await db.close(); }
});

test('visitors can order with a foreign number typed with its country code', () => {
  assert.equal(customerPhone('+44 7911 123456'), '+447911123456');
  assert.equal(customerPhone('+91 98470 12345'), '9847012345');
  for (const bad of ['447911123456', '+91 12345 67890', '+1234', '+44 79 abc', '04936 202020', '']) assert.equal(customerPhone(bad), null, bad);
});

test('one phone number cannot pile up unconfirmed orders', () => {
  const api = read('supabase/functions/oms-api/index.ts');
  assert.match(api, /MAX_WAITING_ORDERS\) throw/);
  assert.ok(api.indexOf('MAX_WAITING_ORDERS) throw') < api.indexOf("rpc('oms_create_order'"));
});

test('the customer page allows only its own scripts', () => {
  const html = read('index.html'), policy = tightenPolicy(html).match(/Content-Security-Policy" content="([^"]+)/)[1];
  assert.equal(inlineScriptHashes(html).length, 2);
  const scripts = policy.split('; ').find(rule => rule.startsWith('script-src'));
  assert.doesNotMatch(scripts, /unsafe|\*|http:/);
  // Code written inside markup would be refused by that policy.
  assert.doesNotMatch(html.replace(/<script[\s\S]*?<\/script>/g, ''), /\son(click|error|load|submit)=/i);
  for (const file of ['app.js', 'orders.js', 'categories.js', 'about-stories.js']) assert.doesNotMatch(read(file), /\son(click|error|load|submit|change)="/, file);
});
