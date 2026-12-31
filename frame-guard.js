// The admin console never runs inside another page's frame, where a hidden overlay could trick staff into
// tapping its buttons. Imported first by admin.js: throwing here stops the rest from loading.
if (window.top !== window.self) {
  document.documentElement.hidden = true;
  throw new Error('The admin console cannot be opened inside another page.');
}
