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
    files[pair] ||= fetch(`/data/dictionary/${pair}.json?v=2`)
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

  /** English homographs: the words around decide noun / verb / adjective. */
  function wantedPos(word, context) {
    const ctx = String(context || '');
    const at = ctx.toLowerCase().indexOf(word.toLowerCase());
    const before = at > 0 ? (ctx.slice(0, at).toLowerCase().match(/([a-z']+)\s+$/) || [])[1] : '';
    const after = at >= 0
      ? (ctx.slice(at + word.length).toLowerCase().match(/^\s+([a-z']+)/) || [])[1] || ''
      : '';
    const determiner = /^(the|a|an|my|your|his|her|its|our|their|this|that|these|those|some|any|every|each|no)$/.test(before || '');
    // "a liquid soap" / "use liquid soap": a following noun makes it an
    // adjective; "the liquid is/in…" keeps it a noun.
    const afterIsNounish = !!after
      && !/^(is|are|was|were|be|been|being|has|have|had|will|would|can|could|should|may|might|must|in|into|on|onto|at|to|for|with|from|of|over|under|through|against|between|about|after|before|and|or|but|that|which|than|then|now|here|there)$/.test(after);
    if (afterIsNounish && (determiner || /^(use|using|add|apply|buy|get|need|want)$/.test(before || ''))) return 'adjective';
    if (/^(to|i|you|we|they|can|could|will|would|should|must|may|might|don't|didn't|doesn't|let's|please)$/.test(before || '')) return 'verb';
    if (determiner) return 'noun';
    return '';
  }

  const near = (a, b) => a === b || (/^(adjective|adverb)$/.test(a) && /^(adjective|adverb)$/.test(b));

  /** known: what the local lexicon is sure this word is here ({lemma, pos}), if anything. */
  function find(dict, lang, raw, context, known) {
    if (!dict) return null;
    const word = clean(raw);
    if (!word) return null;
    const lower = word.toLowerCase();
    const has = (f) => (Object.prototype.hasOwnProperty.call(dict.index, f) ? dict.index[f] : null);
    const ids = lang === 'de'
      ? (/^\p{Lu}/u.test(word) && startsSentence(word, context) && has(lower)) || has(word) || (/^\p{Lu}/u.test(word) ? has(lower) : null)
      : has(lower);
    if (!ids) return null;
    // "turn it on" is not "turn": better no translation than the one of the plain verb.
    if (known && known.lemma.includes(' ') && !/^sich /.test(known.lemma) && !word.includes(' ')) return null;
    const all = known ? [...ids, ...(has(known.lemma) || []), ...(has(known.lemma.toLowerCase()) || [])] : ids;
    const list = [...new Set(all)].map((id) => dict.entries[id]).filter(Boolean);
    const isKnown = (e) => e[2].toLowerCase() === known.lemma.toLowerCase().replace(/^sich /, '') && near(e[0], known.pos);
    const want = lang === 'en' && list.length > 1 ? wantedPos(word, context) : '';
    const [pos, translation, lemma, noun] = (known && list.find(isKnown)) || list.find((e) => e[0] === want) || list[0] || [];
    if (!translation) return null;
    const hit = { lemma, pos, translation, source: 'wikdict' };
    // The card would carry one word's grammar and another's meaning: show it, do not save it.
    // Same for "die See" (sea): the dictionary only has the lake.
    if (known && (!isKnown([pos, translation, lemma]) || known.senseKey === 'see-sea')) hit.otherWord = true;
    // German nouns: [article, plural, 'pl' if plural only]; the plural is '' when the source does not give one.
    if (noun) {
      hit.article = noun[0];
      hit.gender = { der: 'm', die: 'f', das: 'n' }[noun[0]];
      if (noun[1]) hit.pluralForm = noun[1];
      if (noun[2]) hit.pluralOnly = true;
      else if (noun[1] && noun[1] === lemma) hit.samePlural = true;
    }
    return hit;
  }

  async function lookup(from, to, word, context) {
    const r = typeof VocabQuality !== 'undefined' ? VocabQuality.resolveSurface(word, context || '', { lang: from, level: 'B1' }) : null;
    return find(await load(`${from}-${to}`), from, word, context, r?.verified && r.lemma && r.pos ? r : null);
  }

  return { lookup, find, PAIRS };
})();

if (typeof window !== 'undefined') window.BetaDictionary = BetaDictionary;
if (typeof module !== 'undefined') module.exports = BetaDictionary;
