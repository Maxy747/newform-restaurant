// Menu search that forgives spelling: "chiken" finds Chicken, "mandi" finds Mandhi, "alfaam" finds Al Faham.
// Exact matches always win; the looser steps only run when nothing on the menu matches as typed.
const plain = text => String(text || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// One spelling for the letters people mix up when writing these dish names in English.
const fold = word => word
  .replace(/ck/g, 'k').replace(/ph/g, 'f').replace(/aw/g, 'o').replace(/ee|ea/g, 'i').replace(/oo/g, 'u')
  .replace(/([^cs]|^)h/g, '$1').replace(/(.)\1+/g, '$1');
const words = text => plain(text).split(' ').filter(Boolean).map(fold).filter(Boolean);

// Letters added, missing, changed or swapped between two words (anything over `limit` just means too far).
export function editDistance(a, b, limit = 2) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let before = [], last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = last; last = row;
  }
  return last[b.length];
}
const allowed = word => word.length < 4 ? 0 : word.length < 7 ? 1 : 2;

// Popular searches for dishes that may not be on the menu, and what to show instead.
const INSTEAD = [
  { asks: word => editDistance(word, 'biriyani', 2) <= 2 && /^bir/.test(word), name: 'biriyani', show: item => ['mandhi', 'fried_rice'].includes(item.category), note: 'Try our mandhi and rice dishes.' },
];

// Returns {match(item), note}: note is null for exact matches, otherwise a line to show above the dishes.
export function searchMenu(items, query) {
  const typed = String(query || '').trim(), text = typed.toLowerCase();
  if (!text) return { match: () => true, note: null };
  const exact = item => String(item.name || '').toLowerCase().includes(text) || String(item.description || '').toLowerCase().includes(text);
  const wanted = words(typed), joined = wanted.join('');
  // The menu itself spells some dishes two ways ("Alfaham", "Al Faham"): searching either shows both.
  const sameName = item => joined.length > 4 && words(item.name).join('').includes(joined);
  if (items.some(exact)) return { match: item => exact(item) || sameName(item), note: null };

  const none = { match: () => false, note: null };
  if (!joined) return none;
  const close = `No exact match for “${typed}”. Showing the closest dishes.`;
  const pick = (test, note) => {
    const ids = new Set(items.filter(test).map(item => item.id));
    return ids.size ? { match: item => ids.has(item.id), note } : null;
  };
  // Same sound, different spelling or spacing.
  const sounds = pick(item => {
    const name = words(item.name);
    return (joined.length > 2 && name.join('').includes(joined)) || wanted.every(want => want.length > 2 && name.some(word => word.includes(want)));
  }, close);
  if (sounds) return sounds;

  const instead = INSTEAD.find(entry => wanted.some(entry.asks));
  const swap = instead && pick(instead.show, `We don’t have ${instead.name} on the menu. ${instead.note}`);
  if (swap) return swap;

  // Typing mistakes: every word must be close to a word in the dish name; only the closest dishes are kept.
  const scores = new Map();
  for (const item of items) {
    const name = words(item.name);
    let score = 0;
    for (const want of wanted) {
      const limit = allowed(want);
      const best = Math.min(...name.map(word => word.includes(want) ? 0 : editDistance(want, word, limit)), limit + 1);
      if (best > limit) { score = Infinity; break; }
      score += best;
    }
    if (score < Infinity) scores.set(item.id, score);
  }
  const best = Math.min(...scores.values());
  return pick(item => scores.get(item.id) === best, close) || none;
}
