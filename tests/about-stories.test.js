import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { STORY_FOR_HASH, storyAction } from '../about-stories.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('links open a story, leave the open one, or are left to the normal page links', () => {
  assert.equal(storyAction('#storyArabia', undefined), 'open');
  assert.equal(storyAction('#storyArabia', 'table'), 'open');
  assert.equal(storyAction('#menuSection', 'table'), 'leave');
  assert.equal(storyAction('#menuSection', undefined), 'none');
  assert.equal(storyAction('', null), 'none');
});

test('every story has its page, a card linking to it, its photos and an entry in the head script', () => {
  for (const [hash, story] of Object.entries(STORY_FOR_HASH)) {
    assert.ok(html.includes(`<article id="${hash.slice(1)}"`), `${hash} page`);
    assert.ok(html.includes(`<a href="${hash}" class="story-card`), `${hash} card`);
    assert.ok(html.includes(`'${hash}': '${story}'`), `${hash} in the head script`);
    for (const size of ['960', 'full']) assert.ok(existsSync(new URL(`../public/about/story-${story}-${size}.webp`, import.meta.url)), `${story} ${size} photo`);
  }
});
