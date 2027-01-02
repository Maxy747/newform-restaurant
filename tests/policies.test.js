import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const PAGES = ['privacy', 'terms', 'refunds'];

test('policy pages are built, kept by the service worker and linked from the site', () => {
  const config = read('vite.config.js'), worker = read('sw.js'), home = read('index.html'), orders = read('orders.js');
  const footer = home.match(/<nav class="footer-policies"[\s\S]*?<\/nav>/)[0];
  for (const page of PAGES) {
    assert.ok(config.includes(`'${page}.html'`), `${page} is missing from the build`);
    assert.match(worker, new RegExp(`const PAGES = \\[.*'${page}'`));
    assert.ok(footer.includes(`href="${page}.html"`), `${page} is missing from the footer`);
    for (const other of PAGES) assert.ok(read(`${page}.html`).includes(`href="${other}.html"`));
  }
  assert.match(home, /By placing an order you agree[^\n]*terms\.html[^\n]*refunds\.html[^\n]*privacy\.html/);
  assert.match(orders, /By creating an account[^\n]*terms\.html[^\n]*privacy\.html/);
});

test('every policy the restaurant needs has its own linkable section', () => {
  const sections = { privacy: ['cookies', 'data-protection', 'contact'], terms: ['acceptable-use', 'disclaimer', 'contact'], refunds: ['cancellation', 'refund', 'contact'] };
  for (const [page, ids] of Object.entries(sections)) {
    const html = read(`${page}.html`);
    for (const id of ids) assert.ok(html.includes(`<h2 id="${id}">`) && html.includes(`href="#${id}"`), `${page}.html#${id}`);
  }
});

// Deploys run the tests on main first, so unfinished policies can't go live.
test('policy pages on main have no blanks left', { skip: process.env.GITHUB_REF !== 'refs/heads/main' && 'only checked on main' }, () => {
  for (const page of PAGES) assert.doesNotMatch(read(`${page}.html`), /class="(?:blank|policy-draft)"/, `${page}.html still has details to fill in`);
});
