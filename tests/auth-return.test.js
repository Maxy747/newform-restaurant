import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readAuthReturn } from '../auth-return.js';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('account email links are told apart from ordinary page links', () => {
  assert.equal(readAuthReturn('#access_token=a&expires_in=3600&refresh_token=b&token_type=bearer&type=recovery'), 'recovery');
  assert.equal(readAuthReturn('#access_token=a&refresh_token=b&type=signup'), 'session');
  assert.equal(readAuthReturn('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid'), 'expired');
  for (const hash of ['', '#', '#menuSection', '#storyTable', undefined]) assert.equal(readAuthReturn(hash), '');
});

test('the page keeps a working email link until Supabase has read it, and Classic never swallows it', () => {
  assert.match(read('app.js'), /authReturn !== 'recovery' && authReturn !== 'session'\) history\.replaceState/);
  assert.match(read('app.js'), /ui === 'classic' && import\.meta\.env\.PROD && !authReturn/);
  assert.match(read('index.html'), /=== 'classic' && !\/\[#&\]\(access_token\|error_code\)=\/\.test\(location\.hash\)/);
});

test('the reset link returns to the address the customer is on, so it follows a domain move', () => {
  assert.match(read('orders.js'), /resetPasswordForEmail\(email,\{redirectTo:location\.origin\+location\.pathname\}\)/);
});
