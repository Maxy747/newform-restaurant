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
  assert.match(home, /class="checkout-note">[^\n]*terms\.html[^\n]*refunds\.html[^\n]*privacy\.html/);
  assert.match(orders, /class="acct-terms">[^\n]*terms\.html[^\n]*privacy\.html/);
});

test('every policy the restaurant needs has its own linkable section', () => {
  const sections = { privacy: ['cookies', 'data-protection', 'contact'], terms: ['acceptable-use', 'disclaimer', 'contact'], refunds: ['cancellation', 'refund', 'contact'] };
  for (const [page, ids] of Object.entries(sections)) {
    const html = read(`${page}.html`);
    for (const id of ids) assert.ok(html.includes(`<h2 id="${id}">`) && html.includes(`href="#${id}"`), `${page}.html#${id}`);
  }
});

// Unfinished pages may be live only while they say they are drafts, and nobody is asked to agree to a draft.
test('policy pages with blanks are labelled as drafts', () => {
  const pages = PAGES.map(page => [page, read(`${page}.html`)]);
  for (const [page, html] of pages) {
    const draft = html.includes('class="policy-draft"');
    if (html.includes('class="blank"')) assert.ok(draft, `${page}.html has details to fill in but no draft notice`);
    assert.equal(html.includes('content="noindex"'), draft, `${page}.html: noindex goes with the draft notice`);
  }
  if (pages.some(([, html]) => html.includes('class="policy-draft"'))) {
    assert.doesNotMatch(read('index.html') + read('orders.js'), /you agree to our|agree to our <a href="terms/);
  }
});
