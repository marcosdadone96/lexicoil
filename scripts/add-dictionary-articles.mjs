#!/usr/bin/env node
/**
 * Adds [article, plural] to the German nouns of data/dictionary/de-*.json, so the beta can save
 * them as cards. Source: WikDict monolingual de.sqlite3 (CC BY-SA), from German Wiktionary:
 *   https://download.wikdict.com/dictionaries/sqlite/2/de.sqlite3
 *
 * Only unambiguous data goes in: a noun with two genders gets nothing unless REVIEWED has it, and
 * a noun with two plurals keeps the article and an empty plural. Nothing is guessed from the ending.
 * Surnames and place names (Wiktionary writes their article in brackets) are ignored.
 * Run it after build-beta-dictionary.mjs, which rewrites the files without this field.
 *
 *   node --no-warnings scripts/add-dictionary-articles.mjs <de.sqlite3>
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const SRC = process.argv[2];
if (!SRC) { console.error('Falta la ruta a de.sqlite3 de WikDict'); process.exit(2); }
const db = new DatabaseSync(SRC, { readOnly: true });
const entriesOf = db.prepare("select lexentry, gender from entry where written_rep = ? and part_of_speech = 'noun' and lexentry like 'deu/%' and lexentry not like 'deu/!_%' escape '!'");
const formsOf = db.prepare(`select other_written_full f, number n from form where lexentry = ? and "case" = 'Nominative'`);
const ARTICLE = { masculine: 'der', feminine: 'die', neuter: 'das' };

// Checked by hand against the sense we translate (31 dic 2026). Left out on purpose because our
// translation mixes two of them: Band, Schild, Steuer, Verdienst, Alter, Treff, Seidel.
const REVIEWED = Object.fromEntries(`der Mittag Mittage|der Teil Teile|der Ort Orte|der Podcast Podcasts|der Blog Blogs|der Service Services|der Kilometer Kilometer
der Meter Meter|der Liter Liter|der Milliliter Milliliter|der Quadratmeter Quadratmeter|der Laptop Laptops|der Bereich Bereiche|der Fall Fälle|der Moment Momente
der Laden Läden|der Hut Hüte|der Chor Chöre|der Mangel Mängel|der Grad Grade|der Flur Flure|der Husten|der Tropfen Tropfen|der Gang Gänge|der Teller Teller
der Sinn Sinne|der Link Links|der Nebel Nebel|der Elternteil Elternteile|der Fakt Fakten|der Gefallen Gefallen|der Thermostat|der Filter Filter|der Kredit Kredite
der Sieg Siege|der Rasen Rasen|der Kompromiss Kompromisse|der Riss Risse|der Kundenservice|der Check-in Check-ins|der Schnupfen|der Download Downloads|der Fan Fans
der Joghurt|der Eimer Eimer|der Bauer Bauern|der Park Parks|der Herr Herren
die Dame Damen|die App Apps|die Limo Limos|die Post|die Kiste Kisten|die Bar Bars|die Erkenntnis Erkenntnisse|die Faust Fäuste|die Hantel Hanteln|die Mode Moden
die Info Infos|die Alternative Alternativen|die Luft|die Rolle Rollen|die Sorge Sorgen|die Vokabel Vokabeln|die Matte Matten
das Radio Radios|das Ersatzteil Ersatzteile|das Müsli Müslis|das Deutsch|das Taxi Taxis|das Kraut Kräuter|das Plastik|das Mittel Mittel|das Ding Dinge|das Yoga
das Viertel Viertel|das Event Events|das Zelt Zelte|das Kilo Kilos|das Drittel Drittel|das Update Updates|das Haar Haare|das Terminal Terminals|das Virus Viren
das Pfand Pfänder|das Logo Logos|das Maß Maße|das Level Levels|das Fünftel Fünftel|das Modem Modems|das Paar Paare|das Glas Gläser|das Licht Lichter`
  .split(/[|\n]/).map((x) => x.trim().split(' ')).map(([a, l, p]) => [l, [a, p || '']]));

function noun(lemma) {
  if (REVIEWED[lemma]) return REVIEWED[lemma];
  const articles = new Set();
  const plurals = new Set();
  for (const { lexentry, gender } of entriesOf.all(lemma)) {
    const forms = formsOf.all(lexentry);
    if (forms.some((x) => /[()]/.test(x.f))) continue;
    if (ARTICLE[gender]) articles.add(ARTICLE[gender]);
    for (const { f, n } of forms) {
      const m = String(f).match(/^(der|die|das) (\p{Lu}[\p{L}-]*)$/u);
      if (!m) continue;
      if (n === 'Singular' && m[2] === lemma) articles.add(m[1]);
      if (n === 'Plural' && m[1] === 'die') plurals.add(m[2]);
    }
  }
  // Eltern, Daten: plural only.
  if (!articles.size && plurals.size === 1 && plurals.has(lemma)) return ['die', lemma, 'pl'];
  return articles.size === 1 ? [[...articles][0], plurals.size === 1 ? [...plurals][0] : ''] : null;
}

const cache = new Map();
for (const pair of ['de-es', 'de-en']) {
  const file = new URL(`../data/dictionary/${pair}.json`, import.meta.url);
  const dict = JSON.parse(fs.readFileSync(file, 'utf8'));
  let nouns = 0; let found = 0; let withPlural = 0; const none = [];
  for (const e of Object.values(dict.entries)) {
    if (e[0] !== 'noun') continue;
    nouns++;
    const lemma = e[2];
    if (!cache.has(lemma)) cache.set(lemma, noun(lemma));
    const hit = cache.get(lemma);
    e.length = 3;
    if (hit) { e.push(hit); found++; if (hit[1]) withPlural++; } else none.push(lemma);
  }
  fs.writeFileSync(file, `${JSON.stringify(dict)}\n`);
  console.log(`${pair}: ${nouns} sustantivos, ${found} con artículo, ${withPlural} con plural; sin artículo: ${none.slice(0, 40).join(', ')}`);
}
