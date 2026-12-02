// Readable temporary password, e.g. "river-lamp-mango-4821". Generated in the browser.
const WORDS = [
  'river',
  'lamp',
  'cloud',
  'stone',
  'paper',
  'green',
  'tiger',
  'mango',
  'bread',
  'chair',
  'light',
  'train',
  'apple',
  'ocean',
  'pencil',
  'garden',
  'winter',
  'silver',
  'rocket',
  'basket',
  'candle',
  'forest',
  'orange',
  'bottle',
  'pillow',
  'market',
  'button',
  'window',
  'yellow',
  'butter',
  'camel',
  'violet',
];
export function tempPassword() {
  const n = new Uint32Array(4);
  crypto.getRandomValues(n);
  const word = (i) => WORDS[n[i] % WORDS.length];
  return `${word(0)}-${word(1)}-${word(2)}-${1000 + (n[3] % 9000)}`;
}
