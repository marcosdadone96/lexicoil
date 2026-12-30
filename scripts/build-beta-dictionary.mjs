#!/usr/bin/env node
/**
 * Builds data/dictionary/{de-es,de-en,en-es}.json from WikDict (CC BY-SA), filtered hard:
 *   - only words that occur in the exams we serve;
 *   - a translation needs two independent sources (reverse dictionary, or a third language);
 *   - marked senses (archaic, vulgar, technical…) are ignored;
 *   - hand-written glosses in data/dictionary/overrides.json always win.
 * Anything that does not pass is left out: the app then says it does not have the word.
 *
 *   node --no-warnings scripts/build-beta-dictionary.mjs <folder with the WikDict .sqlite3 files> [--report out.txt]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const V = require('../js/engine/vocabQuality.js');
const SRC = process.argv[2];
if (!SRC) { console.error('Falta la carpeta con los .sqlite3 de WikDict'); process.exit(2); }
const reportAt = process.argv.indexOf('--report');
const irregular = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/data/irregular-verbs.json'), 'utf8'));
const overrides = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/dictionary/overrides.json'), 'utf8'));

const POS = {
  Substantiv: 'noun', Noun: 'noun', Proper_noun: 'name', Eigenname: 'name', Verb: 'verb', Adjektiv: 'adjective', Adjective: 'adjective',
  Adverb: 'adverb', Lokaladverb: 'adverb', Temporaladverb: 'adverb', Modaladverb: 'adverb', Konjunktionaladverb: 'adverb', Pronominaladverb: 'adverb',
  Präposition: 'preposition', Preposition: 'preposition', Konjunktion: 'conjunction', Conjunction: 'conjunction', Subjunktion: 'conjunction',
  Numerale: 'numeral', Numeral: 'numeral', Interjektion: 'interjection', Interjection: 'interjection', Gradpartikel: 'adverb', Fokuspartikel: 'adverb', Modalpartikel: 'adverb', Partikel: 'adverb',
};
const BAD_SENSE = /veralt|vulg|derb|abwert|salopp|soldat|jägerspr|seemann|gauner|jugendspr|historisch|heraldik|geolog|mineral|botanik|zoolog|chemie|physik|mathemat|astronom|musik:|sport:|schach|obsol|archa|slang|offens|derog|pejor|dated|nautic|heraldry|astrolog|cricket|baseball|chess|card game|billiard|poker|golf|military|slur|euphem|informal: (sex|penis)|sexual|prostitut|coffee:|computing|typograph|geometry|mathematic|physics|chemistry|botany|zoology|anatomy: (?!body)|biblical|poetic|rare\b|dialect|regional|scotland|colloquial/i;
// Regional, archaic or odd choices seen while reviewing the output by hand.
const ODD = new Set('cras,apli,pega,polola,carrete,apolillar,jarana,fámulo,correrse,restorán,arribar,parqueadero,parquear,cicla,plata,mas,sor,natalicio,balompié,estío,libraco,libracho,librejo,nomás,finde,verbigracia,embalarse,cofa,nadadura,escriptor,lecho,novato,rotativo,polea,eo ipso,ortejo,esqueje,presea,dechado,tiita,médium,perplejo,mimbrera,apostasy,inculpatory,incriminating,thoroughgoing,installation art,stracks,vakzinieren,repetieren,gefälligst,taxe,entlehnen,cosedor,erstwhile,descry,propitious,ameliorate,crotch,intercourse,alas,edifice,fraught,elucidate,proffer,straightway,timepiece,abandonment,abandono,savour,doc,labour,gratuitous,utilise,sackerl,velo,buddel,krängen,disponibel,gaudi,anhaben,elter,parkieren,zwo,outen,frater,anziehsachen,heimtier,zeitwort,geschlechtswort,omnibus,schwatzen,saufen,walken'.split(','));
const BAD_WORD = /^(puta|puto|mierda|coño|joder|follar|polla|culo|fuck|shit|cunt|cock|dick|pussy|ass|arse|bitch|whore|Scheiße|ficken|Fotze|Hure|Schwanz|maricón|negro de mierda|nigger|faggot)$/i;

const EDGES = {}; // pair -> lemmaLower -> [{lemma,pos,sense,list,score}]
for (const p of ['de-es', 'de-en', 'en-es', 'en-de']) {
  const db = new DatabaseSync(path.join(SRC, `${p}.sqlite3`), { readOnly: true });
  const m = new Map();
  for (const r of db.prepare('select lexentry, sense, written_rep, trans_list, score, is_good from translation order by rowid').all()) {
    const pos = POS[(String(r.lexentry).match(/__(.+?)__\d+$/) || [])[1]] || null;
    if (!pos || pos === 'name' || !r.trans_list) continue;
    const key = r.written_rep.toLowerCase();
    if (!m.has(key)) m.set(key, []);
    m.get(key).push({ lemma: r.written_rep, pos, sense: r.sense || '', list: r.trans_list.split(' | '), score: Number(r.score) || 0, good: r.is_good });
  }
  EDGES[p] = m;
}
const transSet = (pair, word) => new Set((EDGES[pair].get(String(word).toLowerCase()) || []).flatMap((e) => e.list.map((x) => x.toLowerCase())));
const confirmed = {
  'de-en': (l, t) => transSet('en-de', t).has(l.toLowerCase()),
  'en-de': (l, t) => transSet('de-en', t).has(l.toLowerCase()),
  'de-es': (l, t) => [...transSet('de-en', l)].some((e) => transSet('en-es', e).has(t.toLowerCase())),
  'en-es': (l, t) => [...transSet('en-de', l)].some((d) => transSet('de-es', d).has(t.toLowerCase())),
};

const MIN_SCORE = 0.9;

function gloss(pair, lemma, pos, frequent = false) {
  const [from, to] = pair.split('-');
  const rows = (EDGES[pair].get(lemma.toLowerCase()) || []).filter((e) => e.pos === pos && e.lemma === lemma && e.good && !BAD_SENSE.test(e.sense));
  const rank = new Map();
  rows.forEach((e, i) => e.list.forEach((t, k) => {
    if (BAD_WORD.test(t) || ODD.has(t.toLowerCase()) || t.split(/\s+/).length > 3 || /[,;()\d/]/.test(t)) return;
    if (to === 'de' && (pos === 'noun') !== /^\p{Lu}/u.test(t)) return;
    if (to === 'es' && /^\p{Lu}/u.test(t)) return;
    if (pos === 'verb' && to === 'de' && !/n$/.test(t)) return;
    if (pos === 'verb' && to === 'es' && !/(ar|er|ir|ír|se)(\s|$)/.test(t)) return;
    rank.set(t, (rank.get(t) || 0) + (e.score / 100) / (k + 1) / Math.sqrt(i + 1));
  }));
  const all = [...rank].sort((a, b) => b[1] - a[1]);
  const ok = all.filter(([t]) => confirmed[pair](lemma, t));
  if (!ok.length) return null;
  const best = ok[0][1];
  // The strongest unconfirmed one far above the confirmed ones means the sources disagree.
  if (all[0][1] > best * 4) return null;
  // A second meaning is only worth showing when it is nearly as well attested as the first.
  const keep = ok.filter(([, s]) => s >= best * 0.45).slice(0, 2).map(([t]) => t);
  // Another part of speech of this same word is far better attested but failed the checks:
  // showing only the marginal one would teach the wrong meaning (cope = "capa pluvial").
  const raw = {};
  for (const e of EDGES[pair].get(lemma.toLowerCase()) || []) if (e.lemma.toLowerCase() === lemma.toLowerCase()) raw[e.pos] = Math.max(raw[e.pos] || 0, e.score);
  if ((raw[pos] || 0) < Math.max(...Object.values(raw)) * 0.6) return null;
  // Frequent words were reviewed one by one, so a low score alone does not drop them.
  if (best < MIN_SCORE && !frequent) return null;
  return { t: keep, s: best };
}

// ── inflected form → lemma ────────────────────────────────────────────────
const has = (lang, lemma, pos) => ['es', 'en', 'de'].some((to) => to !== lang && EDGES[`${lang}-${to}`]?.get(lemma.toLowerCase())?.some((e) => e.lemma === lemma && e.pos === pos));
const forms = { de: new Map(), en: new Map() };
const addForm = (lang, f, lemma, pos) => { const m = forms[lang]; if (!m.has(f)) m.set(f, []); if (!m.get(f).some((x) => x[0] === lemma && x[1] === pos)) m.get(f).push([lemma, pos]); };
const PREFIX = 'ab an auf aus bei ein fest her hin los mit nach statt teil um vor weg weiter zu zurück zusammen vorbei kennen heraus hinaus herein dar durch frei fort'.split(' ');
const INSEP = 'be ent er ge miss ver zer über unter wider wieder hinter emp'.split(' ');
for (const [inf, pr3, pt, pp] of irregular.de) {
  const add = (pre, sep) => {
    const L = pre + inf;
    if (pre && !has('de', L, 'verb')) return;
    const put = (f) => addForm('de', f, L, 'verb');
    const st = inf.replace(/e?n$/, '');
    const bare = [st + 'e', st + 'en', inf, st + 't', st + 'et', pr3, pt, pt + 'en', pt + 'n', pt + 'st', pt + 't', pr3.replace(/t$/, 'st')];
    bare.forEach((x) => put(pre + x));
    const p2 = sep ? pre + pp : pre ? pre + pp.replace(/^ge/, '') : pp;
    put(p2); if (sep) put(pre + 'zu' + inf);
  };
  add('', false);
  PREFIX.forEach((p) => add(p, true));
  INSEP.forEach((p) => add(p, false));
}
for (const [b, past, pp] of irregular.en) { [b, past, pp].forEach((f) => f.split('/').forEach((x) => addForm('en', x, b, 'verb'))); }
for (const n of V.DE_NOUNS.values()) { addForm('de', n.lemma, n.lemma, 'noun'); if (n.plural) { addForm('de', n.plural, n.lemma, 'noun'); addForm('de', `${n.plural}n`, n.lemma, 'noun'); } }
for (const n of V.EN_NOUNS.values()) if (n.plural) addForm('en', n.plural, n.lemma, 'noun');

const UML = { ä: 'a', ö: 'o', ü: 'u' };
const deUml = (s) => { const i = Math.max(s.lastIndexOf('ä'), s.lastIndexOf('ö'), s.lastIndexOf('ü')); return i < 0 ? null : s.slice(0, i) + UML[s[i]] + s.slice(i + 1); };
function lemmasDe(f) {
  const out = [];
  const add = (l, pos) => { if (l && l.length > 1 && has('de', l, pos) && !out.some((x) => x[0] === l && x[1] === pos)) out.push([l, pos]); };
  if (/^\p{Lu}/u.test(f)) {
    add(f, 'noun');
    if (!out.length) for (const s of ['en', 'nen', 'er', 'ern', 'es', 'e', 'n', 's']) if (f.endsWith(s)) { const b = f.slice(0, -s.length); if (b.length < 3) continue; add(b, 'noun'); const u = deUml(b); if (u && /^(er|ern|e|en|n)$/.test(s)) add(u, 'noun'); }
    if (!out.length) { const u = deUml(f); if (u) add(u, 'noun'); }
    if (!out.length) { const low = f.toLowerCase(); if (/en$/.test(low)) add(low, 'verb'); }
    return out;
  }
  for (const p of ['adverb', 'preposition', 'conjunction', 'adjective', 'numeral', 'verb']) add(f, p);
  // "freien", "schönen": far more often the adjective than the rare verb spelled the same.
  if (/[^e]en$/.test(f)) add(f.slice(0, -2), 'adjective');
  if (out.length) return out;
  const st = [];
  for (const s of ['ere', 'eren', 'erer', 'eres', 'erem', 'ste', 'sten', 'ster', 'este', 'esten', 'er', 'e', 'en', 'es', 'em']) if (f.endsWith(s)) st.push(f.slice(0, -s.length));
  for (const b of st) { add(b, 'adjective'); const u = deUml(b); if (u) add(u, 'adjective'); if (/[aeou]l$|r$/.test(b) === false && /[lr]$/.test(b)) add(`${b.slice(0, -1)}e${b.slice(-1)}`, 'adjective'); }
  const vb = [];
  for (const s of ['est', 'et', 'e', 'st', 't', 'ete', 'eten', 'te', 'ten', 'test', 'tet']) if (f.endsWith(s)) vb.push(f.slice(0, -s.length));
  for (const b of vb) if (b.length > 1) { add(`${b}en`, 'verb'); if (/(el|er)$/.test(b)) add(`${b}n`, 'verb'); }
  const g = f.match(/^(.*?)ge(.+?)e?t$/);
  if (g && (g[1] === '' || PREFIX.includes(g[1]))) { add(`${g[1]}${g[2]}en`, 'verb'); add(`${g[1]}${g[2]}n`, 'verb'); }
  const z = f.match(/^(.+?)zu(.+en)$/); if (z && PREFIX.includes(z[1])) add(z[1] + z[2], 'verb');
  return out;
}
function lemmasEn(f, inflectedOnly = false) {
  const out = [];
  const add = (l, pos) => { if (l && l.length > 1 && has('en', l, pos) && !out.some((x) => x[0] === l && x[1] === pos)) out.push([l, pos]); };
  if (!inflectedOnly) if (!inflectedOnly) for (const p of ['noun', 'verb', 'adjective', 'adverb', 'preposition', 'conjunction', 'numeral']) add(f, p);
  const strip = (s, pos, ...alts) => { if (f.endsWith(s)) { const b = f.slice(0, -s.length); if (b.length > 1) { [b, ...alts.map((a) => b + a)].forEach((x) => add(x, pos)); if (/([bdgklmnprt])\1$/.test(b)) add(b.slice(0, -1), pos); } } };
  if (out.length) return out;
  if (/ies$/.test(f)) { add(f.slice(0, -3) + 'y', 'noun'); add(f.slice(0, -3) + 'y', 'verb'); }
  else if (/s$/.test(f) && !/ss$/.test(f)) { add(f.slice(0, -1), 'noun'); add(f.slice(0, -1), 'verb'); if (!out.length) strip('es', 'noun'); if (!out.length) strip('es', 'verb'); }
  if (/ied$/.test(f)) add(f.slice(0, -3) + 'y', 'verb');
  strip('ing', 'verb', 'e'); strip('ed', 'verb', 'e');
  if (!out.length) { if (/i(er|est)$/.test(f)) add(f.replace(/i(er|est)$/, 'y'), 'adjective'); strip('er', 'adjective', 'e'); strip('est', 'adjective', 'e'); }
  return out;
}

// ── corpus ────────────────────────────────────────────────────────────────
function corpus(files) {
  const freq = new Map();
  const seen = new Set();
  const walk = (o, k) => {
    if (typeof o === 'string') {
      if (/^(id|voice|hash|url|type|module|origin|image|topicTag|passageId|status|publishedBy|schema)$/i.test(k || '') || seen.has(o)) return;
      seen.add(o);
      for (const m of o.matchAll(/\p{L}[\p{L}'’-]*/gu)) {
        const start = m.index === 0 || /[.!?:„“"»(\n]\s*$/.test(o.slice(0, m.index));
        const w = m[0].replace(/['’]s$/, '');
        const key = start ? `^${w}` : w;
        freq.set(key, (freq.get(key) || 0) + 1);
      }
    } else if (o && typeof o === 'object') for (const i in o) walk(o[i], Array.isArray(o) ? k : i);
  };
  files.forEach((f) => { const p = path.join(ROOT, f); if (fs.existsSync(p)) walk(JSON.parse(fs.readFileSync(p, 'utf8'))); });
  return freq;
}
const CORPUS = {
  de: corpus(['data/exams/de_A2.json', 'data/exams/de_B1.json', 'library/reusable-seed/de_B1.json', 'library/reusable-seed/de_A2.json']),
  en: corpus(['data/exams/en_B1.json', 'library/reusable-seed/en_B1.json']),
};

const report = [];
for (const lang of ['de', 'en']) {
  const occ = new Map();
  for (const [k, n] of CORPUS[lang]) if (k[0] !== '^') occ.set(lang === 'en' && k !== 'I' ? k.toLowerCase() : k, (occ.get(lang === 'en' && k !== 'I' ? k.toLowerCase() : k) || 0) + n);
  for (const [k, n] of CORPUS[lang]) if (k[0] === '^') { const w = k.slice(1); const l = w.toLowerCase(); const key = occ.has(l) ? l : lang === 'en' ? l : w; occ.set(key, (occ.get(key) || 0) + n); }
  const total = [...occ.values()].reduce((a, b) => a + b, 0);
  for (const to of ['es', 'en'].filter((x) => x !== lang)) {
    const pair = `${lang}-${to}`;
    const entries = {}; const index = {}; const freqOf = new Map(); let covered = 0;
    for (const [f, n] of occ) {
      const own = overrides[lang][f.replace(/’/g, "'")] || (lang === 'en' ? overrides[lang][f.replace(/’/g, "'").toLowerCase()] : null);
      if (own) { covered += own[to] ? n : 0; if (own[to]) {
        index[f] = [f]; entries[f] = [own.pos, own[to], own.lemma || f]; freqOf.set(f, n);
        if (own.alt) { index[f].push(`${f}|alt`); entries[`${f}|alt`] = [own.alt.pos, own.alt[to], own.lemma || f]; }
      } continue; }
      const known = forms[lang].get(f) || [];
      const cands = known.length ? [...known, ...(lang === 'en' ? lemmasEn(f) : [])] : lang === 'de' ? lemmasDe(f) : lemmasEn(f);
      const hits = [];
      for (const [lemma, pos] of cands) {
        const id = `${lemma}|${pos}`;
        const o = overrides[lang][`${lemma}|${pos}`];
        if (o === null) continue;
        const g = o ? (o[to] ? { t: o[to].split(', '), s: 99 } : null) : gloss(pair, lemma, pos, n >= 12);
        if (g && !hits.some((h) => h.id === id)) hits.push({ id, lemma, pos, ...g });
      }
      if (!hits.length && lang === 'en' && !known.length) for (const [lemma, pos] of lemmasEn(f, true)) {
        const g = gloss(pair, lemma, pos, n >= 12);
        if (g) hits.push({ id: `${lemma}|${pos}`, lemma, pos, ...g });
      }
      if (!hits.length && lang === 'en' && !known.length) for (const [lemma, pos] of lemmasEn(f, true)) {
        const g = gloss(pair, lemma, pos, n >= 12);
        if (g) hits.push({ id: `${lemma}|${pos}`, lemma, pos, ...g });
      }
      if (!hits.length) continue;
      hits.sort((a, b) => b.s - a.s);
      const keep = hits.filter((h) => h.s >= hits[0].s * 0.5).slice(0, 2);
      index[f] = keep.map((h) => h.id);
      keep.forEach((h) => { entries[h.id] = [h.pos, h.t.join(', '), h.lemma]; freqOf.set(h.id, (freqOf.get(h.id) || 0) + n); });
      covered += n;
    }
    const out = { source: 'WikDict (wikdict.com), from Wiktionary via DBnary. Filtered and edited.', license: 'CC BY-SA 4.0', entries, index };
    fs.writeFileSync(path.join(ROOT, `data/dictionary/${pair}.json`), `${JSON.stringify(out)}\n`);
    console.log(pair, 'lemas', Object.keys(entries).length, 'formas', Object.keys(index).length, `cobertura ${(100 * covered / total).toFixed(1)}% de las palabras`, `${(fs.statSync(path.join(ROOT, `data/dictionary/${pair}.json`)).size / 1024).toFixed(0)} KB`);
    report.push(`## ${pair}`, ...[...freqOf].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${n}\t${id}\t${entries[id][1]}`), `## faltan ${pair}`, ...[...occ].filter(([f]) => !index[f]).sort((a, b) => b[1] - a[1]).slice(0, 400).map(([f, n]) => `${n}\t${f}`));
  }
}
if (reportAt > 0) fs.writeFileSync(process.argv[reportAt + 1], report.join('\n'));
