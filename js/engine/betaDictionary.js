/**
 * Beta dictionary: word glosses from data/dictionary/{pair}.json (WikDict, filtered and edited
 * by scripts/build-beta-dictionary.mjs). Never guesses: an unknown word returns null.
 */
const BetaDictionary = (() => {
  const files = {};
  const PAIRS = ['de-es', 'de-en', 'en-es'];
  const clean = (w) => String(w || '').trim().replace(/’/g, "'").replace(/^(der|die|das|to|the|sich)\s+(?=\S)/i, '');

  async function load(pair) {
    if (!PAIRS.includes(pair)) return null;
    files[pair] ||= fetch(`/data/dictionary/${pair}.json?v=1`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((d) => { if (!d) delete files[pair]; return d; });
    return files[pair];
  }

  /** Is this word the first of a sentence in its context? (only then its capital says nothing) */
  function startsSentence(word, context) {
    const at = String(context || '').indexOf(word);
    return at === 0 || (at > 0 && /[.!?:„“"»\n]\s*$/.test(context.slice(0, at)));
  }

  /** English homographs: the word before decides between noun and verb. */
  function wantedPos(word, context) {
    const at = String(context || '').toLowerCase().indexOf(word.toLowerCase());
    const before = at > 0 ? (context.slice(0, at).toLowerCase().match(/([a-z']+)\s+$/) || [])[1] : '';
    if (/^(to|i|you|we|they|can|could|will|would|should|must|may|might|don't|didn't|doesn't|let's|please)$/.test(before || '')) return 'verb';
    if (/^(the|a|an|my|your|his|her|its|our|their|this|that|these|those|some|any|every|each|no)$/.test(before || '')) return 'noun';
    return '';
  }

  function find(dict, lang, raw, context) {
    if (!dict) return null;
    const word = clean(raw);
    if (!word) return null;
    const lower = word.toLowerCase();
    const has = (f) => (Object.prototype.hasOwnProperty.call(dict.index, f) ? dict.index[f] : null);
    const ids = lang === 'de'
      ? (/^\p{Lu}/u.test(word) && startsSentence(word, context) && has(lower)) || has(word) || (/^\p{Lu}/u.test(word) ? has(lower) : null)
      : has(lower);
    if (!ids) return null;
    const list = ids.map((id) => dict.entries[id]).filter(Boolean);
    const want = lang === 'en' && list.length > 1 ? wantedPos(word, context) : '';
    const [pos, translation, lemma] = list.find((e) => e[0] === want) || list[0] || [];
    return translation ? { lemma, pos, translation, source: 'wikdict' } : null;
  }

  async function lookup(from, to, word, context) {
    return find(await load(`${from}-${to}`), from, word, context);
  }

  return { lookup, find, PAIRS };
})();

if (typeof window !== 'undefined') window.BetaDictionary = BetaDictionary;
if (typeof module !== 'undefined') module.exports = BetaDictionary;
