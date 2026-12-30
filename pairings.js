// "Pairs well with" on a dish: a fixed list per category, by dish name. Names that are not on the menu,
// or are out of stock, are skipped, and a vegetarian dish only ever suggests vegetarian ones.
export const PAIRINGS = {
  mandhi: ['Mint Lime', 'Green Salad', 'Arabian Falooda'],
  broast_alfaham: ['Kuboos', 'Garlic Naan', 'Mint Lime'],
  beef: ['Porotta', 'Nool Porata', 'Lime Soda'],
  chicken: ['Butter Naan', 'Porotta', 'Fresh Lime'],
  seafood: ['Porotta', 'Veg Fried Rice', 'Fresh Lime'],
  mutton: ['Porotta', 'Butter Naan', 'Mint Lime'],
  veg: ['Butter Naan', 'Veg Fried Rice', 'Fresh Lime'],
  starters: ['Veg Fried Rice', 'Veg Noodles', 'Fresh Lime'],
  noodles: ['Gobi Manchurian', 'Chilly Chicken', 'Fresh Lime'],
  fried_rice: ['Gobi Manchurian', 'Chilly Chicken', 'Fresh Lime'],
  breads: ['Butter Chicken', 'Paneer Butter Masala', 'Beef Fry (Ularthiyathu)'],
  soups: ['Chicken 65', 'Gobi 65', 'Garlic Naan'],
  snacks: ['Tea', 'Coffee', 'Fresh Lime'],
};
const key = name => String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
export function pairsWith(item, items) {
  return (PAIRINGS[item?.category] || [])
    .map(name => items.find(other => key(other.name) === key(name) && other.id !== item.id && other.available !== false))
    .filter(other => other && (item.diet !== 'veg' || other.diet === 'veg'));
}
