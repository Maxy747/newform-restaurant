// The three "Our story" pages inside About (index.html, .story-page). Each has its own address
// (#storyTable, …) so it can be shared and the Back button works. They open the same way in both
// website layouts (Settings → Pages): while one is open, <html data-story> hides every [data-page]
// section and shows that story; the header, phone bar and cart stay. The inline <head> script sets
// data-story before first paint for a shared link, so keep its list in step with this one.
export const STORY_FOR_HASH = { '#storyTable': 'table', '#storyArabia': 'arabia', '#storyKerala': 'kerala' };

// What tapping an in-page link should do: open a story, leave the open one, or nothing special.
export function storyAction(hash, openStory) {
  if (Object.hasOwn(STORY_FOR_HASH, hash)) return 'open';
  return openStory ? 'leave' : 'none';
}

export function setupStories({ isMultiPage, pageForHash, pageAnchorY }) {
  const root = document.documentElement;
  const siteTitle = document.title;
  let aboutY = 0; // where the visitor was in About, to put them back there
  const jump = top => {
    window.scrollTo({ top, behavior: 'instant' });
    window.dispatchEvent(new Event('scroll')); // re-run the nav highlight and menu bar
  };
  const show = hash => {
    if (!root.dataset.story) aboutY = window.scrollY;
    root.dataset.story = STORY_FOR_HASH[hash];
    if (isMultiPage()) root.dataset.currentPage = 'about';
    const heading = document.querySelector(`${hash} h2`);
    document.title = `${heading.textContent} | NEWFORM`;
    jump(0);
    heading.focus({ preventScroll: true }); // screen readers start at the new page
  };
  const hide = () => {
    delete root.dataset.story;
    document.title = siteTitle;
  };
  const address = hash => `${location.pathname}${location.search}${hash}`;

  // Capture phase and registered before setupPages, so this runs ahead of the page and scroll links.
  document.addEventListener('click', event => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const hash = event.target.closest?.('a[href^="#"]')?.getAttribute('href');
    if (!hash) return;
    const action = storyAction(hash, root.dataset.story);
    if (action === 'none') return;
    if (action === 'open') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (location.hash !== hash) history.pushState(null, '', address(hash));
      show(hash);
      return;
    }
    hide();
    if (isMultiPage()) {
      const target = hash === '#' ? '' : hash; // Home has no #name
      event.preventDefault();
      event.stopImmediatePropagation();
      root.dataset.currentPage = pageForHash[hash] || 'home';
      history.pushState(null, '', address(target));
      jump(pageAnchorY(target));
    } else {
      // Single page: back to where they were, then the link's own handler glides to its section.
      history.pushState(null, '', address(''));
      jump(aboutY);
    }
  }, true);

  window.addEventListener('popstate', event => {
    if (storyAction(location.hash, null) === 'open') {
      event.stopImmediatePropagation();
      show(location.hash);
    } else if (root.dataset.story) {
      event.stopImmediatePropagation();
      hide();
      if (isMultiPage()) root.dataset.currentPage = pageForHash[location.hash] || 'home';
      jump(aboutY);
    }
  });

  if (storyAction(location.hash, null) === 'open') show(location.hash);
}
