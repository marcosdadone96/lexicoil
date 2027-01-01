/**
 * VocabQuality — shared fail-closed vocabulary validation/normalisation (B1).
 *
 * One source of truth for Goethe B1 (de) and Cambridge B1 (en) lexical
 * identity: language + certification + level + lemma + POS + sense.
 * Used by the browser (tooltip/save/flashcards), Netlify functions
 * (vocab-cache structured lookup) and offline tests. UMD: browser global
 * `VocabQuality`, Node `require(...)`.
 *
 * Policy: a word may be *shown* with an unverified gloss, but it may only be
 * *saved as correct* when lemma/POS/forms are verified locally (tables
 * below) or arrive as a complete, coherent structured entry from a trusted
 * source (validated AI lookup / curated dictionary / explicit manual entry).
 * Unknown or fragmentary surfaces resolve to `lemmaUncertain: true`,
 * `saveable: false` — never to an invented infinitive/lemma.
 */
const VocabQuality = (() => {
  'use strict';

  const VERSION = 2;
  const CACHE_VERSION = 'vq2';
  const CERT_BY_LANG = Object.freeze({ de: 'goethe', en: 'cambridge' });
  const LANG_BY_CERT = Object.freeze({ goethe: 'de', cambridge: 'en' });

  // ── generic helpers ────────────────────────────────────────────────────
  const norm = (s) => String(s || '').trim().normalize('NFC');
  const low = (s) => norm(s).toLowerCase();
  const cap = (s) => { const t = norm(s); return t ? t.charAt(0).toUpperCase() + t.slice(1) : t; };
  const isCap = (s) => /^[A-ZÄÖÜ]/.test(norm(s));

  function normLang(lang, certification) {
    const l = low(lang).slice(0, 2);
    if (l === 'de' || l === 'en') return l;
    const c = low(certification);
    if (LANG_BY_CERT[c]) return LANG_BY_CERT[c];
    return l || '';
  }
  function normCert(lang, certification) {
    const c = low(certification);
    if (c === 'goethe' || c === 'cambridge') return c;
    return CERT_BY_LANG[lang] || '';
  }
  function normPos(pos) {
    const p = low(pos).replace(/[\s_-]+/g, ' ');
    if (!p) return '';
    if (['noun', 'n', 'substantiv', 'sustantivo'].includes(p)) return 'noun';
    if (['verb', 'v', 'phrasal verb', 'phrasal'].includes(p)) return p.includes('phrasal') ? 'phrasal verb' : 'verb';
    if (['adjective', 'adj', 'adjektiv'].includes(p)) return 'adjective';
    if (['adverb', 'adv'].includes(p)) return 'adverb';
    if (['preposition', 'prep', 'präposition'].includes(p)) return 'preposition';
    if (['conjunction', 'conj', 'konjunktion', 'connector'].includes(p)) return 'conjunction';
    if (['article', 'artikel'].includes(p)) return 'article';
    if (['pronoun', 'pronomen'].includes(p)) return 'pronoun';
    if (['phrase', 'expression', 'collocation', 'idiom'].includes(p)) return 'phrase';
    if (['function', 'function word', 'other'].includes(p)) return 'function';
    return p;
  }
  const FUNCTION_POS = new Set(['preposition', 'conjunction', 'article', 'pronoun', 'function']);

  function isJunkText(raw) {
    const t = norm(raw);
    if (!t) return true;
    if (/MYMEMORY WARNING|QUOTA EXCEEDED|YOU USED ALL/i.test(t)) return true;
    if (/https?:\/\//i.test(t)) return true;
    if (/\bwww\./i.test(t)) return true;
    // Bare spam domains ("fivestar…com/…") without scheme/www.
    if (/\b[\w-]+(?:\.[\w-]+)+\.(?:com|net|org|io|info|biz|xyz|top|site|online)\b/i.test(t)) return true;
    if (/\S+@\S+\.\S+/.test(t)) return true;
    if (/<[^>]+>/.test(t)) return true;
    if (/^(null|undefined|nan|n\/a|-+|\?+)$/i.test(t)) return true;
    return false;
  }

  // ── German tables ──────────────────────────────────────────────────────
  // [lemma, article, plural|null, flags]  plural null + 'noPlural' = explicit
  // no plural; flags may contain 'pluralOnly' (lemma is the plural form) or
  // 'samePlural' (plural identical to singular).
  const DE_NOUN_ROWS = [
    ['Kind', 'das', 'Kinder'], ['Problem', 'das', 'Probleme'], ['Frau', 'die', 'Frauen'],
    ['Mann', 'der', 'Männer'], ['Haus', 'das', 'Häuser'], ['Stadt', 'die', 'Städte'],
    ['Buch', 'das', 'Bücher'], ['Lehrer', 'der', 'Lehrer', 'samePlural'],
    ['Lehrerin', 'die', 'Lehrerinnen'], ['Schüler', 'der', 'Schüler', 'samePlural'],
    ['Schülerin', 'die', 'Schülerinnen'], ['Freund', 'der', 'Freunde'],
    ['Freundin', 'die', 'Freundinnen'], ['Arbeit', 'die', 'Arbeiten'],
    ['Zeit', 'die', null, 'noPlural'], ['Wasser', 'das', null, 'noPlural'],
    ['Geld', 'das', null, 'noPlural'], ['Information', 'die', 'Informationen'],
    ['Frage', 'die', 'Fragen'], ['Antwort', 'die', 'Antworten'], ['Tür', 'die', 'Türen'],
    ['Fenster', 'das', 'Fenster', 'samePlural'], ['Tisch', 'der', 'Tische'],
    ['Stuhl', 'der', 'Stühle'], ['Garten', 'der', 'Gärten'], ['Hund', 'der', 'Hunde'],
    ['Katze', 'die', 'Katzen'], ['Auto', 'das', 'Autos'], ['Zug', 'der', 'Züge'],
    ['Bus', 'der', 'Busse'], ['Hotel', 'das', 'Hotels'], ['Zimmer', 'das', 'Zimmer', 'samePlural'],
    ['Wohnung', 'die', 'Wohnungen'], ['Schule', 'die', 'Schulen'], ['Kurs', 'der', 'Kurse'],
    ['Beruf', 'der', 'Berufe'], ['Firma', 'die', 'Firmen'], ['Urlaub', 'der', 'Urlaube'],
    ['Reise', 'die', 'Reisen'], ['Tag', 'der', 'Tage'], ['Nacht', 'die', 'Nächte'],
    ['Jahr', 'das', 'Jahre'], ['Monat', 'der', 'Monate'], ['Woche', 'die', 'Wochen'],
    ['Stunde', 'die', 'Stunden'], ['Morgen', 'der', 'Morgen', 'samePlural'],
    ['Abend', 'der', 'Abende'], ['Name', 'der', 'Namen'], ['Preis', 'der', 'Preise'],
    ['Euro', 'der', 'Euro', 'samePlural'], ['Eltern', 'die', 'Eltern', 'pluralOnly'],
    ['Leute', 'die', 'Leute', 'pluralOnly'], ['Ferien', 'die', 'Ferien', 'pluralOnly'],
    ['Kosten', 'die', 'Kosten', 'pluralOnly'], ['Geschwister', 'die', 'Geschwister', 'pluralOnly'],
    ['Mädchen', 'das', 'Mädchen', 'samePlural'], ['Junge', 'der', 'Jungen'],
    ['Mensch', 'der', 'Menschen'], ['Person', 'die', 'Personen'],
    ['Computer', 'der', 'Computer', 'samePlural'], ['Handy', 'das', 'Handys'],
    ['Bahnhof', 'der', 'Bahnhöfe'], ['Flughafen', 'der', 'Flughäfen'],
    ['Krankenhaus', 'das', 'Krankenhäuser'], ['Universität', 'die', 'Universitäten'],
    ['Bibliothek', 'die', 'Bibliotheken'], ['Zeitung', 'die', 'Zeitungen'],
    ['Frühstück', 'das', 'Frühstücke'], ['Mittagessen', 'das', 'Mittagessen', 'samePlural'],
    ['Abendessen', 'das', 'Abendessen', 'samePlural'], ['Geburtstag', 'der', 'Geburtstage'],
    ['Wochenende', 'das', 'Wochenenden'], ['Wetter', 'das', null, 'noPlural'],
    ['Gesundheit', 'die', null, 'noPlural'], ['Umwelt', 'die', null, 'noPlural'],
    ['Sprache', 'die', 'Sprachen'], ['Wort', 'das', 'Wörter'], ['Text', 'der', 'Texte'],
    ['Beispiel', 'das', 'Beispiele'], ['Übung', 'die', 'Übungen'], ['Prüfung', 'die', 'Prüfungen'],
    ['Aufgabe', 'die', 'Aufgaben'], ['Ergebnis', 'das', 'Ergebnisse'],
    ['Erfahrung', 'die', 'Erfahrungen'], ['Meinung', 'die', 'Meinungen'],
    ['Möglichkeit', 'die', 'Möglichkeiten'], ['Unterschied', 'der', 'Unterschiede'],
    ['Vorschlag', 'der', 'Vorschläge'], ['Entscheidung', 'die', 'Entscheidungen'],
    ['Entwicklung', 'die', 'Entwicklungen'], ['Beziehung', 'die', 'Beziehungen'],
    ['Gesellschaft', 'die', 'Gesellschaften'], ['Regierung', 'die', 'Regierungen'],
    ['Bevölkerung', 'die', null, 'noPlural'], ['Verkehr', 'der', null, 'noPlural'],
    ['Natur', 'die', null, 'noPlural'], ['Kunst', 'die', 'Künste'],
    ['Musik', 'die', null, 'noPlural'], ['Sport', 'der', null, 'noPlural'],
    ['Spiel', 'das', 'Spiele'], ['Film', 'der', 'Filme'], ['Lied', 'das', 'Lieder'],
    ['Bild', 'das', 'Bilder'], ['Foto', 'das', 'Fotos'], ['Brief', 'der', 'Briefe'],
    ['E-Mail', 'die', 'E-Mails'], ['Telefon', 'das', 'Telefone'], ['Adresse', 'die', 'Adressen'],
    ['Nummer', 'die', 'Nummern'], ['Seite', 'die', 'Seiten'], ['Anfang', 'der', 'Anfänge'],
    ['Ende', 'das', 'Enden'], ['Grund', 'der', 'Gründe'], ['Ziel', 'das', 'Ziele'],
    ['Plan', 'der', 'Pläne'], ['Termin', 'der', 'Termine'], ['Treffen', 'das', 'Treffen', 'samePlural'],
    ['Gespräch', 'das', 'Gespräche'], ['Hilfe', 'die', null, 'noPlural'],
    ['Angst', 'die', 'Ängste'], ['Freude', 'die', null, 'noPlural'],
    ['Glück', 'das', null, 'noPlural'], ['Liebe', 'die', null, 'noPlural'],
    ['Leben', 'das', 'Leben', 'samePlural'], ['Tod', 'der', 'Tode'],
    ['Krankheit', 'die', 'Krankheiten'], ['Arzt', 'der', 'Ärzte'], ['Ärztin', 'die', 'Ärztinnen'],
    ['Patient', 'der', 'Patienten'], ['Medikament', 'das', 'Medikamente'],
    ['Schmerz', 'der', 'Schmerzen'], ['Körper', 'der', 'Körper', 'samePlural'],
    ['Kopf', 'der', 'Köpfe'], ['Hand', 'die', 'Hände'], ['Auge', 'das', 'Augen'],
    ['Ohr', 'das', 'Ohren'], ['Mund', 'der', 'Münder'], ['Herz', 'das', 'Herzen'],
    ['Rücken', 'der', 'Rücken', 'samePlural'], ['Fuß', 'der', 'Füße'],
    ['Bein', 'das', 'Beine'], ['Arm', 'der', 'Arme'], ['Bank', 'die', 'Bänke'],
    ['Schloss', 'das', 'Schlösser'], ['See', 'der', 'Seen'], ['Leiter', 'die', 'Leitern'],
    ['Arbeitsplatz', 'der', 'Arbeitsplätze'], ['Schulbuch', 'das', 'Schulbücher'],
    ['Kinderbuch', 'das', 'Kinderbücher'], ['Haustür', 'die', 'Haustüren'],
    ['Wohnzimmer', 'das', 'Wohnzimmer', 'samePlural'], ['Schlafzimmer', 'das', 'Schlafzimmer', 'samePlural'],
    ['Badezimmer', 'das', 'Badezimmer', 'samePlural'], ['Bushaltestelle', 'die', 'Bushaltestellen'],
    ['Stadtgarten', 'der', 'Stadtgärten'], ['Ticket', 'das', 'Tickets'],
    ['Straße', 'die', 'Straßen'], ['Platz', 'der', 'Plätze'], ['Markt', 'der', 'Märkte'],
    ['Geschäft', 'das', 'Geschäfte'], ['Restaurant', 'das', 'Restaurants'],
    ['Küche', 'die', 'Küchen'], ['Balkon', 'der', 'Balkone'], ['Nachbar', 'der', 'Nachbarn'],
    ['Nachbarin', 'die', 'Nachbarinnen'], ['Chef', 'der', 'Chefs'], ['Team', 'das', 'Teams'],
    ['Brot', 'das', 'Brote'], ['Kaffee', 'der', null, 'noPlural'], ['Tee', 'der', null, 'noPlural'],
    ['Milch', 'die', null, 'noPlural'], ['Essen', 'das', 'Essen', 'samePlural'],
    ['Welt', 'die', 'Welten'], ['Land', 'das', 'Länder'], ['Dorf', 'das', 'Dörfer'],
    ['Berg', 'der', 'Berge'], ['Fluss', 'der', 'Flüsse'], ['Meer', 'das', 'Meere'],
    ['Insel', 'die', 'Inseln'], ['Wald', 'der', 'Wälder'], ['Baum', 'der', 'Bäume'],
    ['Blume', 'die', 'Blumen'], ['Tier', 'das', 'Tiere'], ['Vogel', 'der', 'Vögel'],
    ['Fisch', 'der', 'Fische'], ['Pferd', 'das', 'Pferde'], ['Kleid', 'das', 'Kleider'],
    ['Hose', 'die', 'Hosen'], ['Hemd', 'das', 'Hemden'], ['Schuh', 'der', 'Schuhe'],
    ['Jacke', 'die', 'Jacken'], ['Tasche', 'die', 'Taschen'], ['Brille', 'die', 'Brillen'],
    ['Uhr', 'die', 'Uhren'], ['Schlüssel', 'der', 'Schlüssel', 'samePlural'],
    ['Fahrrad', 'das', 'Fahrräder'], ['Flugzeug', 'das', 'Flugzeuge'],
    ['Schiff', 'das', 'Schiffe'], ['Brücke', 'die', 'Brücken'], ['Kirche', 'die', 'Kirchen'],
    ['Museum', 'das', 'Museen'], ['Theater', 'das', 'Theater', 'samePlural'],
    ['Kino', 'das', 'Kinos'], ['Büro', 'das', 'Büros'], ['Fabrik', 'die', 'Fabriken'],
    ['Ausbildung', 'die', 'Ausbildungen'], ['Bewerbung', 'die', 'Bewerbungen'],
    ['Gehalt', 'das', 'Gehälter'], ['Vertrag', 'der', 'Verträge'],
    ['Rechnung', 'die', 'Rechnungen'], ['Versicherung', 'die', 'Versicherungen'],
    ['Ausweis', 'der', 'Ausweise'], ['Pass', 'der', 'Pässe'], ['Formular', 'das', 'Formulare'],
    ['Unterschrift', 'die', 'Unterschriften'], ['Zukunft', 'die', null, 'noPlural'],
    ['Vergangenheit', 'die', null, 'noPlural'], ['Gegenwart', 'die', null, 'noPlural'],
    ['Kindheit', 'die', null, 'noPlural'], ['Jugend', 'die', null, 'noPlural'],
    ['Familie', 'die', 'Familien'], ['Vater', 'der', 'Väter'], ['Mutter', 'die', 'Mütter'],
    ['Sohn', 'der', 'Söhne'], ['Tochter', 'die', 'Töchter'], ['Bruder', 'der', 'Brüder'],
    ['Schwester', 'die', 'Schwestern'], ['Großvater', 'der', 'Großväter'],
    ['Großmutter', 'die', 'Großmütter'], ['Baby', 'das', 'Babys'],
    ['Erwachsene', 'der', 'Erwachsenen'], ['Gast', 'der', 'Gäste'],
    ['Kunde', 'der', 'Kunden'], ['Kundin', 'die', 'Kundinnen'],
    ['Besucher', 'der', 'Besucher', 'samePlural'], ['Einwohner', 'der', 'Einwohner', 'samePlural'],
  ];
  const GENDER_OF_ARTICLE = { der: 'm', die: 'f', das: 'n' };
  const DE_NOUNS = new Map();
  const DE_NOUN_FORM = new Map(); // lower surface -> {lemma, form}
  for (const [lemma, article, plural, flag] of DE_NOUN_ROWS) {
    const entry = {
      lemma, article, gender: GENDER_OF_ARTICLE[article],
      plural: plural || null, pluralOnly: flag === 'pluralOnly',
      noPlural: flag === 'noPlural', samePlural: flag === 'samePlural',
    };
    DE_NOUNS.set(low(lemma), entry);
    const addForm = (form, kind) => {
      if (!form) return;
      const k = low(form);
      if (!DE_NOUN_FORM.has(k)) DE_NOUN_FORM.set(k, { lemma, form: kind });
    };
    addForm(lemma, entry.pluralOnly ? 'plural' : 'singular');
    if (plural && !entry.samePlural) addForm(plural, 'plural');
    // dative plural (-n unless plural already ends in -n/-s)
    if (plural && !/[ns]$/i.test(plural)) addForm(`${plural}n`, 'plural-dative');
    // genitive singular masc/neut -(e)s (only as a recognition form)
    if (article !== 'die' && !entry.pluralOnly) {
      addForm(`${lemma}s`, 'genitive');
      if (/(s|ß|x|z)$/i.test(lemma)) addForm(`${lemma}es`, 'genitive');
    }
    // weak masculine / -e nouns: accusative/dative/genitive -n/-en
    if (article === 'der' && /(e|ent|ant|ist|at)$/i.test(lemma) && plural) addForm(plural, 'oblique');
  }
  // Ambiguous nouns: sense must be chosen by context keywords or explicitly.
  const DE_AMBIGUOUS_NOUNS = {
    bank: [
      { senseKey: 'bank-financial', plural: 'Banken', article: 'die', gender: 'f', hints: ['geld', 'konto', 'kredit', 'euro', 'zahlen', 'überweisen', 'karte'] },
      { senseKey: 'bank-bench', plural: 'Bänke', article: 'die', gender: 'f', hints: ['park', 'sitzen', 'saß', 'setzen', 'baum', 'garten'] },
    ],
    see: [
      { senseKey: 'see-lake', plural: 'Seen', article: 'der', gender: 'm', hints: ['schwimmen', 'boot', 'ufer', 'fisch', 'berg'] },
      { senseKey: 'see-sea', plural: 'Seen', article: 'die', gender: 'f', hints: ['strand', 'meer', 'küste', 'welle', 'schiff', 'urlaub am'] },
    ],
    schloss: [
      { senseKey: 'schloss-castle', plural: 'Schlösser', article: 'das', gender: 'n', hints: ['könig', 'besuchen', 'garten', 'stadt', 'alt'] },
      { senseKey: 'schloss-lock', plural: 'Schlösser', article: 'das', gender: 'n', hints: ['tür', 'schlüssel', 'kaputt', 'öffnen', 'fahrrad'] },
    ],
    leiter: [
      { senseKey: 'leiter-ladder', plural: 'Leitern', article: 'die', gender: 'f', hints: ['steigen', 'wand', 'dach', 'hoch'] },
      { senseKey: 'leiter-leader', plural: 'Leiter', article: 'der', gender: 'm', hints: ['team', 'abteilung', 'chef', 'projekt', 'kurs'] },
    ],
    wort: [
      { senseKey: 'wort-single', plural: 'Wörter', article: 'das', gender: 'n', hints: ['vokabel', 'liste', 'bedeutung', 'lernen'] },
      { senseKey: 'wort-utterance', plural: 'Worte', article: 'das', gender: 'n', hints: ['sagte', 'sprach', 'rede', 'dank'] },
    ],
  };

  // [lemma, present3, praeteritum3, participle, aux, prefix, prefixType, reflexive, imperativeDu]
  // prefixType: separable | inseparable | none. Reflexive lemmas are stored
  // without "sich"; displayLemma adds it.
  const DE_VERB_ROWS = [
    ['sein', 'ist', 'war', 'gewesen', 'sein', '', 'none', false, 'sei'],
    ['haben', 'hat', 'hatte', 'gehabt', 'haben', '', 'none', false, 'hab'],
    ['werden', 'wird', 'wurde', 'geworden', 'sein', '', 'none', false, 'werde'],
    ['können', 'kann', 'konnte', 'gekonnt', 'haben', '', 'none', false, ''],
    ['müssen', 'muss', 'musste', 'gemusst', 'haben', '', 'none', false, ''],
    ['wollen', 'will', 'wollte', 'gewollt', 'haben', '', 'none', false, ''],
    ['dürfen', 'darf', 'durfte', 'gedurft', 'haben', '', 'none', false, ''],
    ['sollen', 'soll', 'sollte', 'gesollt', 'haben', '', 'none', false, ''],
    ['mögen', 'mag', 'mochte', 'gemocht', 'haben', '', 'none', false, ''],
    ['wissen', 'weiß', 'wusste', 'gewusst', 'haben', '', 'none', false, 'wisse'],
    ['gehen', 'geht', 'ging', 'gegangen', 'sein', '', 'none', false, 'geh'],
    ['kommen', 'kommt', 'kam', 'gekommen', 'sein', '', 'none', false, 'komm'],
    ['fahren', 'fährt', 'fuhr', 'gefahren', 'sein', '', 'none', false, 'fahr'],
    ['laufen', 'läuft', 'lief', 'gelaufen', 'sein', '', 'none', false, 'lauf'],
    ['fliegen', 'fliegt', 'flog', 'geflogen', 'sein', '', 'none', false, 'flieg'],
    ['reisen', 'reist', 'reiste', 'gereist', 'sein', '', 'none', false, 'reise'],
    ['bleiben', 'bleibt', 'blieb', 'geblieben', 'sein', '', 'none', false, 'bleib'],
    ['sterben', 'stirbt', 'starb', 'gestorben', 'sein', '', 'none', false, 'stirb'],
    ['geschehen', 'geschieht', 'geschah', 'geschehen', 'sein', '', 'none', false, ''],
    ['gelingen', 'gelingt', 'gelang', 'gelungen', 'sein', '', 'none', false, ''],
    ['wachsen', 'wächst', 'wuchs', 'gewachsen', 'sein', '', 'none', false, 'wachs'],
    ['fallen', 'fällt', 'fiel', 'gefallen', 'sein', '', 'none', false, 'fall'],
    ['steigen', 'steigt', 'stieg', 'gestiegen', 'sein', '', 'none', false, 'steig'],
    ['schwimmen', 'schwimmt', 'schwamm', 'geschwommen', 'sein', '', 'none', false, 'schwimm'],
    ['rennen', 'rennt', 'rannte', 'gerannt', 'sein', '', 'none', false, 'renn'],
    ['machen', 'macht', 'machte', 'gemacht', 'haben', '', 'none', false, 'mach'],
    ['sagen', 'sagt', 'sagte', 'gesagt', 'haben', '', 'none', false, 'sag'],
    ['geben', 'gibt', 'gab', 'gegeben', 'haben', '', 'none', false, 'gib'],
    ['nehmen', 'nimmt', 'nahm', 'genommen', 'haben', '', 'none', false, 'nimm'],
    ['sehen', 'sieht', 'sah', 'gesehen', 'haben', '', 'none', false, 'sieh'],
    ['essen', 'isst', 'aß', 'gegessen', 'haben', '', 'none', false, 'iss'],
    ['trinken', 'trinkt', 'trank', 'getrunken', 'haben', '', 'none', false, 'trink'],
    ['sprechen', 'spricht', 'sprach', 'gesprochen', 'haben', '', 'none', false, 'sprich'],
    ['lesen', 'liest', 'las', 'gelesen', 'haben', '', 'none', false, 'lies'],
    ['schreiben', 'schreibt', 'schrieb', 'geschrieben', 'haben', '', 'none', false, 'schreib'],
    ['arbeiten', 'arbeitet', 'arbeitete', 'gearbeitet', 'haben', '', 'none', false, 'arbeite'],
    ['wohnen', 'wohnt', 'wohnte', 'gewohnt', 'haben', '', 'none', false, 'wohn'],
    ['kaufen', 'kauft', 'kaufte', 'gekauft', 'haben', '', 'none', false, 'kauf'],
    ['helfen', 'hilft', 'half', 'geholfen', 'haben', '', 'none', false, 'hilf'],
    ['finden', 'findet', 'fand', 'gefunden', 'haben', '', 'none', false, 'finde'],
    ['denken', 'denkt', 'dachte', 'gedacht', 'haben', '', 'none', false, 'denk'],
    ['bringen', 'bringt', 'brachte', 'gebracht', 'haben', '', 'none', false, 'bring'],
    ['rufen', 'ruft', 'rief', 'gerufen', 'haben', '', 'none', false, 'ruf'],
    ['schlagen', 'schlägt', 'schlug', 'geschlagen', 'haben', '', 'none', false, 'schlag'],
    ['stehen', 'steht', 'stand', 'gestanden', 'haben', '', 'none', false, 'steh'],
    ['sitzen', 'sitzt', 'saß', 'gesessen', 'haben', '', 'none', false, 'sitz'],
    ['liegen', 'liegt', 'lag', 'gelegen', 'haben', '', 'none', false, 'lieg'],
    ['heißen', 'heißt', 'hieß', 'geheißen', 'haben', '', 'none', false, 'heiß'],
    ['öffnen', 'öffnet', 'öffnete', 'geöffnet', 'haben', '', 'none', false, 'öffne'],
    ['warten', 'wartet', 'wartete', 'gewartet', 'haben', '', 'none', false, 'warte'],
    ['tanzen', 'tanzt', 'tanzte', 'getanzt', 'haben', '', 'none', false, 'tanz'],
    ['nutzen', 'nutzt', 'nutzte', 'genutzt', 'haben', '', 'none', false, 'nutz'],
    ['lernen', 'lernt', 'lernte', 'gelernt', 'haben', '', 'none', false, 'lern'],
    ['spielen', 'spielt', 'spielte', 'gespielt', 'haben', '', 'none', false, 'spiel'],
    ['hören', 'hört', 'hörte', 'gehört', 'haben', '', 'none', false, 'hör'],
    ['fragen', 'fragt', 'fragte', 'gefragt', 'haben', '', 'none', false, 'frag'],
    ['antworten', 'antwortet', 'antwortete', 'geantwortet', 'haben', '', 'none', false, 'antworte'],
    ['leben', 'lebt', 'lebte', 'gelebt', 'haben', '', 'none', false, 'leb'],
    ['lieben', 'liebt', 'liebte', 'geliebt', 'haben', '', 'none', false, 'lieb'],
    ['suchen', 'sucht', 'suchte', 'gesucht', 'haben', '', 'none', false, 'such'],
    ['zeigen', 'zeigt', 'zeigte', 'gezeigt', 'haben', '', 'none', false, 'zeig'],
    ['stellen', 'stellt', 'stellte', 'gestellt', 'haben', '', 'none', false, 'stell'],
    ['legen', 'legt', 'legte', 'gelegt', 'haben', '', 'none', false, 'leg'],
    ['setzen', 'setzt', 'setzte', 'gesetzt', 'haben', '', 'none', true, 'setz'],
    ['brauchen', 'braucht', 'brauchte', 'gebraucht', 'haben', '', 'none', false, 'brauch'],
    ['kennen', 'kennt', 'kannte', 'gekannt', 'haben', '', 'none', false, 'kenn'],
    ['treffen', 'trifft', 'traf', 'getroffen', 'haben', '', 'none', false, 'triff'],
    ['schlafen', 'schläft', 'schlief', 'geschlafen', 'haben', '', 'none', false, 'schlaf'],
    ['tragen', 'trägt', 'trug', 'getragen', 'haben', '', 'none', false, 'trag'],
    ['halten', 'hält', 'hielt', 'gehalten', 'haben', '', 'none', false, 'halt'],
    ['lassen', 'lässt', 'ließ', 'gelassen', 'haben', '', 'none', false, 'lass'],
    ['beginnen', 'beginnt', 'begann', 'begonnen', 'haben', 'be', 'inseparable', false, 'beginn'],
    ['gewinnen', 'gewinnt', 'gewann', 'gewonnen', 'haben', '', 'none', false, 'gewinn'],
    ['verlieren', 'verliert', 'verlor', 'verloren', 'haben', 'ver', 'inseparable', false, 'verlier'],
    ['vergessen', 'vergisst', 'vergaß', 'vergessen', 'haben', 'ver', 'inseparable', false, 'vergiss'],
    ['verstehen', 'versteht', 'verstand', 'verstanden', 'haben', 'ver', 'inseparable', false, 'versteh'],
    ['bekommen', 'bekommt', 'bekam', 'bekommen', 'haben', 'be', 'inseparable', false, 'bekomm'],
    ['erklären', 'erklärt', 'erklärte', 'erklärt', 'haben', 'er', 'inseparable', false, 'erklär'],
    ['erzählen', 'erzählt', 'erzählte', 'erzählt', 'haben', 'er', 'inseparable', false, 'erzähl'],
    ['besuchen', 'besucht', 'besuchte', 'besucht', 'haben', 'be', 'inseparable', false, 'besuch'],
    ['bezahlen', 'bezahlt', 'bezahlte', 'bezahlt', 'haben', 'be', 'inseparable', false, 'bezahl'],
    ['bestellen', 'bestellt', 'bestellte', 'bestellt', 'haben', 'be', 'inseparable', false, 'bestell'],
    ['entscheiden', 'entscheidet', 'entschied', 'entschieden', 'haben', 'ent', 'inseparable', true, 'entscheide'],
    ['empfehlen', 'empfiehlt', 'empfahl', 'empfohlen', 'haben', 'emp', 'inseparable', false, 'empfiehl'],
    ['gehören', 'gehört', 'gehörte', 'gehört', 'haben', '', 'none', false, 'gehör'],
    ['gefallen', 'gefällt', 'gefiel', 'gefallen', 'haben', '', 'none', false, 'gefall'],
    ['studieren', 'studiert', 'studierte', 'studiert', 'haben', '', 'none', false, 'studiere'],
    ['telefonieren', 'telefoniert', 'telefonierte', 'telefoniert', 'haben', '', 'none', false, 'telefoniere'],
    ['organisieren', 'organisiert', 'organisierte', 'organisiert', 'haben', '', 'none', false, 'organisiere'],
    ['interessieren', 'interessiert', 'interessierte', 'interessiert', 'haben', '', 'none', true, 'interessiere'],
    ['freuen', 'freut', 'freute', 'gefreut', 'haben', '', 'none', true, 'freu'],
    ['erinnern', 'erinnert', 'erinnerte', 'erinnert', 'haben', 'er', 'inseparable', true, 'erinnere'],
    ['beeilen', 'beeilt', 'beeilte', 'beeilt', 'haben', 'be', 'inseparable', true, 'beeil'],
    ['setzen', 'setzt', 'setzte', 'gesetzt', 'haben', '', 'none', true, 'setz'],
    ['fühlen', 'fühlt', 'fühlte', 'gefühlt', 'haben', '', 'none', true, 'fühl'],
    ['ärgern', 'ärgert', 'ärgerte', 'geärgert', 'haben', '', 'none', true, 'ärgere'],
    ['wundern', 'wundert', 'wunderte', 'gewundert', 'haben', '', 'none', true, 'wundere'],
    ['beschweren', 'beschwert', 'beschwerte', 'beschwert', 'haben', 'be', 'inseparable', true, 'beschwer'],
    ['unterhalten', 'unterhält', 'unterhielt', 'unterhalten', 'haben', 'unter', 'inseparable', true, 'unterhalt'],
    ['übernehmen', 'übernimmt', 'übernahm', 'übernommen', 'haben', 'über', 'inseparable', false, 'übernimm'],
    ['überweisen', 'überweist', 'überwies', 'überwiesen', 'haben', 'über', 'inseparable', false, 'überweis'],
    ['überraschen', 'überrascht', 'überraschte', 'überrascht', 'haben', 'über', 'inseparable', false, 'überrasch'],
    ['unterschreiben', 'unterschreibt', 'unterschrieb', 'unterschrieben', 'haben', 'unter', 'inseparable', false, 'unterschreib'],
    ['unternehmen', 'unternimmt', 'unternahm', 'unternommen', 'haben', 'unter', 'inseparable', false, 'unternimm'],
    ['unterstützen', 'unterstützt', 'unterstützte', 'unterstützt', 'haben', 'unter', 'inseparable', false, 'unterstütz'],
    ['untersuchen', 'untersucht', 'untersuchte', 'untersucht', 'haben', 'unter', 'inseparable', false, 'untersuch'],
    // separable (prefix at clause end; participle prefix+ge+root; zu: prefix+zu+root)
    ['anrufen', 'ruft an', 'rief an', 'angerufen', 'haben', 'an', 'separable', false, 'ruf an'],
    ['aufstehen', 'steht auf', 'stand auf', 'aufgestanden', 'sein', 'auf', 'separable', false, 'steh auf'],
    ['einkaufen', 'kauft ein', 'kaufte ein', 'eingekauft', 'haben', 'ein', 'separable', false, 'kauf ein'],
    ['mitkommen', 'kommt mit', 'kam mit', 'mitgekommen', 'sein', 'mit', 'separable', false, 'komm mit'],
    ['fernsehen', 'sieht fern', 'sah fern', 'ferngesehen', 'haben', 'fern', 'separable', false, 'sieh fern'],
    ['stattfinden', 'findet statt', 'fand statt', 'stattgefunden', 'haben', 'statt', 'separable', false, ''],
    ['vorbeikommen', 'kommt vorbei', 'kam vorbei', 'vorbeigekommen', 'sein', 'vorbei', 'separable', false, 'komm vorbei'],
    ['vorbeigehen', 'geht vorbei', 'ging vorbei', 'vorbeigegangen', 'sein', 'vorbei', 'separable', false, 'geh vorbei'],
    ['teilnehmen', 'nimmt teil', 'nahm teil', 'teilgenommen', 'haben', 'teil', 'separable', false, 'nimm teil'],
    ['nachschlagen', 'schlägt nach', 'schlug nach', 'nachgeschlagen', 'haben', 'nach', 'separable', false, 'schlag nach'],
    ['anfangen', 'fängt an', 'fing an', 'angefangen', 'haben', 'an', 'separable', false, 'fang an'],
    ['ankommen', 'kommt an', 'kam an', 'angekommen', 'sein', 'an', 'separable', false, 'komm an'],
    ['abfahren', 'fährt ab', 'fuhr ab', 'abgefahren', 'sein', 'ab', 'separable', false, 'fahr ab'],
    ['aussteigen', 'steigt aus', 'stieg aus', 'ausgestiegen', 'sein', 'aus', 'separable', false, 'steig aus'],
    ['einsteigen', 'steigt ein', 'stieg ein', 'eingestiegen', 'sein', 'ein', 'separable', false, 'steig ein'],
    ['umsteigen', 'steigt um', 'stieg um', 'umgestiegen', 'sein', 'um', 'separable', false, 'steig um'],
    ['aufhören', 'hört auf', 'hörte auf', 'aufgehört', 'haben', 'auf', 'separable', false, 'hör auf'],
    ['aufmachen', 'macht auf', 'machte auf', 'aufgemacht', 'haben', 'auf', 'separable', false, 'mach auf'],
    ['zumachen', 'macht zu', 'machte zu', 'zugemacht', 'haben', 'zu', 'separable', false, 'mach zu'],
    ['aufräumen', 'räumt auf', 'räumte auf', 'aufgeräumt', 'haben', 'auf', 'separable', false, 'räum auf'],
    ['anziehen', 'zieht an', 'zog an', 'angezogen', 'haben', 'an', 'separable', true, 'zieh an'],
    ['ausziehen', 'zieht aus', 'zog aus', 'ausgezogen', 'sein', 'aus', 'separable', true, 'zieh aus'],
    ['anmelden', 'meldet an', 'meldete an', 'angemeldet', 'haben', 'an', 'separable', true, 'melde an'],
    ['vorstellen', 'stellt vor', 'stellte vor', 'vorgestellt', 'haben', 'vor', 'separable', true, 'stell vor'],
    ['vorschlagen', 'schlägt vor', 'schlug vor', 'vorgeschlagen', 'haben', 'vor', 'separable', false, 'schlag vor'],
    ['einladen', 'lädt ein', 'lud ein', 'eingeladen', 'haben', 'ein', 'separable', false, 'lade ein'],
    ['abholen', 'holt ab', 'holte ab', 'abgeholt', 'haben', 'ab', 'separable', false, 'hol ab'],
    ['mitnehmen', 'nimmt mit', 'nahm mit', 'mitgenommen', 'haben', 'mit', 'separable', false, 'nimm mit'],
    ['mitbringen', 'bringt mit', 'brachte mit', 'mitgebracht', 'haben', 'mit', 'separable', false, 'bring mit'],
    ['ausfüllen', 'füllt aus', 'füllte aus', 'ausgefüllt', 'haben', 'aus', 'separable', false, 'füll aus'],
    ['ausgeben', 'gibt aus', 'gab aus', 'ausgegeben', 'haben', 'aus', 'separable', false, 'gib aus'],
    ['einschlafen', 'schläft ein', 'schlief ein', 'eingeschlafen', 'sein', 'ein', 'separable', false, 'schlaf ein'],
    ['aufwachen', 'wacht auf', 'wachte auf', 'aufgewacht', 'sein', 'auf', 'separable', false, 'wach auf'],
    ['weggehen', 'geht weg', 'ging weg', 'weggegangen', 'sein', 'weg', 'separable', false, 'geh weg'],
    ['losgehen', 'geht los', 'ging los', 'losgegangen', 'sein', 'los', 'separable', false, 'geh los'],
    ['zurückkommen', 'kommt zurück', 'kam zurück', 'zurückgekommen', 'sein', 'zurück', 'separable', false, 'komm zurück'],
    ['weitergehen', 'geht weiter', 'ging weiter', 'weitergegangen', 'sein', 'weiter', 'separable', false, 'geh weiter'],
    ['zuhören', 'hört zu', 'hörte zu', 'zugehört', 'haben', 'zu', 'separable', false, 'hör zu'],
    ['nachdenken', 'denkt nach', 'dachte nach', 'nachgedacht', 'haben', 'nach', 'separable', false, 'denk nach'],
    ['kennenlernen', 'lernt kennen', 'lernte kennen', 'kennengelernt', 'haben', 'kennen', 'separable', false, 'lerne kennen'],
    ['untergehen', 'geht unter', 'ging unter', 'untergegangen', 'sein', 'unter', 'separable', false, 'geh unter'],
    ['überfahren', 'fährt über', 'fuhr über', 'übergefahren', 'sein', 'über', 'separable', false, 'fahr über'],
    ['umziehen', 'zieht um', 'zog um', 'umgezogen', 'sein', 'um', 'separable', false, 'zieh um'],
    ['durchführen', 'führt durch', 'führte durch', 'durchgeführt', 'haben', 'durch', 'separable', false, 'führ durch'],
    ['zusammenarbeiten', 'arbeitet zusammen', 'arbeitete zusammen', 'zusammengearbeitet', 'haben', 'zusammen', 'separable', false, 'arbeite zusammen'],
    ['feststellen', 'stellt fest', 'stellte fest', 'festgestellt', 'haben', 'fest', 'separable', false, 'stell fest'],
    ['vorbereiten', 'bereitet vor', 'bereitete vor', 'vorbereitet', 'haben', 'vor', 'separable', true, 'bereite vor'],
    ['abschließen', 'schließt ab', 'schloss ab', 'abgeschlossen', 'haben', 'ab', 'separable', false, 'schließ ab'],
    ['anbieten', 'bietet an', 'bot an', 'angeboten', 'haben', 'an', 'separable', false, 'biete an'],
    ['aussehen', 'sieht aus', 'sah aus', 'ausgesehen', 'haben', 'aus', 'separable', false, 'sieh aus'],
    ['ansehen', 'sieht an', 'sah an', 'angesehen', 'haben', 'an', 'separable', false, 'sieh an'],
    ['aufpassen', 'passt auf', 'passte auf', 'aufgepasst', 'haben', 'auf', 'separable', false, 'pass auf'],
    ['angeben', 'gibt an', 'gab an', 'angegeben', 'haben', 'an', 'separable', false, 'gib an'],
    ['zustimmen', 'stimmt zu', 'stimmte zu', 'zugestimmt', 'haben', 'zu', 'separable', false, 'stimm zu'],
    ['absagen', 'sagt ab', 'sagte ab', 'abgesagt', 'haben', 'ab', 'separable', false, 'sag ab'],
    ['anprobieren', 'probiert an', 'probierte an', 'anprobiert', 'haben', 'an', 'separable', false, 'probiere an'],
    ['ausprobieren', 'probiert aus', 'probierte aus', 'ausprobiert', 'haben', 'aus', 'separable', false, 'probiere aus'],
  ];
  const DE_VERBS = new Map();
  const DE_VERB_FORM = new Map(); // lower surface (single token) -> {lemma, form}
  const DE_SEPARABLE_PREFIXES = ['zurück', 'zusammen', 'vorbei', 'weiter', 'statt', 'durch', 'fern', 'teil', 'nach', 'fest', 'über', 'unter', 'mit', 'auf', 'aus', 'ein', 'vor', 'bei', 'weg', 'los', 'her', 'hin', 'an', 'ab', 'zu', 'um'];
  const DE_INSEPARABLE_PREFIXES = ['miss', 'emp', 'ent', 'zer', 'ver', 'be', 'er', 'ge'];
  function deZuInfinitive(v) {
    if (!v) return '';
    if (v.prefixType === 'separable') return `${v.prefix}zu${v.lemma.slice(v.prefix.length)}`;
    return `zu ${v.lemma}`;
  }
  for (const [lemma, present3, praeteritum3, participle, aux, prefix, prefixType, reflexive, imperativeDu] of DE_VERB_ROWS) {
    const v = { lemma, present3, praeteritum3, participle, aux, prefix: prefix || '', prefixType, reflexive: !!reflexive, imperativeDu: imperativeDu || '' };
    v.zuInfinitive = deZuInfinitive(v);
    v.displayLemma = v.reflexive ? `sich ${lemma}` : lemma;
    DE_VERBS.set(lemma, v);
    const add = (form, kind) => {
      const f = low(form);
      if (!f || f.includes(' ')) return;
      if (!DE_VERB_FORM.has(f)) DE_VERB_FORM.set(f, { lemma, form: kind });
    };
    add(lemma, 'infinitive');
    add(participle, 'participle');
    if (prefixType === 'separable') {
      add(v.zuInfinitive, 'zu-infinitive');
      // glued finite (subordinate clause): anruft / anrief / root finite + prefix
      add(`${prefix}${low(present3).split(' ')[0]}`, 'finite-glued');
      add(`${prefix}${low(praeteritum3).split(' ')[0]}`, 'praeteritum-glued');
    } else {
      add(present3, 'present3');
      add(praeteritum3, 'praeteritum3');
      add(imperativeDu, 'imperative');
    }
  }
  // Generated finite forms (ich/du/ihr, praeteritum plural) so clicked
  // finite surfaces resolve without inventing lemmas. Irregular du-forms
  // are explicit; regular du follows epenthesis/sibilant rules.
  const DE_DU_IRREGULAR = {
    sein: 'bist', haben: 'hast', werden: 'wirst', können: 'kannst', müssen: 'musst',
    wollen: 'willst', dürfen: 'darfst', sollen: 'sollst', mögen: 'magst', wissen: 'weißt',
    geben: 'gibst', nehmen: 'nimmst', sehen: 'siehst', essen: 'isst', fahren: 'fährst',
    sprechen: 'sprichst', lesen: 'liest', helfen: 'hilfst', treffen: 'triffst',
    schlafen: 'schläfst', tragen: 'trägst', halten: 'hältst', lassen: 'lässt',
    fallen: 'fällst', laufen: 'läufst', wachsen: 'wächst', schlagen: 'schlägst',
    sterben: 'stirbst', vergessen: 'vergisst', empfehlen: 'empfiehlst',
    anbieten: 'bietest', einladen: 'lädst', anfangen: 'fängst',
  };
  function deDuForm(v) {
    if (DE_DU_IRREGULAR[v.lemma]) return DE_DU_IRREGULAR[v.lemma];
    const root3 = low(v.present3).split(' ')[0];
    const rootInf = v.prefixType === 'separable' ? v.lemma.slice(v.prefix.length) : v.lemma;
    const stem = rootInf.endsWith('en') ? rootInf.slice(0, -2) : rootInf.slice(0, -1);
    if (/(s|ß|z|x)$/.test(stem)) return `${stem}t`;
    if (/(?:chn|ffn|gn|kn|dn|tm|dm|fn)$/.test(stem) || /[dt]$/.test(stem)) return `${stem}est`;
    // stem-vowel change verbs keep the present3 stem (fährt->fährst pattern
    // is covered by the irregular map for B1 core verbs)
    void root3;
    return `${stem}st`;
  }
  for (const v of DE_VERBS.values()) {
    const addForm = (form, kind) => {
      const f = low(form);
      if (!f || f.includes(' ')) return;
      if (!DE_VERB_FORM.has(f)) DE_VERB_FORM.set(f, { lemma: v.lemma, form: kind });
    };
    const rootInf = v.prefixType === 'separable' ? v.lemma.slice(v.prefix.length) : v.lemma;
    const stem = rootInf.endsWith('en') ? rootInf.slice(0, -2) : rootInf.slice(0, -1);
    if (v.prefixType !== 'separable') {
      addForm(deDuForm(v), 'present2');
      addForm(`${stem}e`, 'present1');
      addForm(low(v.praeteritum3), 'praeteritum1');
      if (!/(en|n)$/.test(low(v.praeteritum3))) addForm(`${low(v.praeteritum3)}en`, 'praeteritum-plural');
    }
  }

  // finite root forms that can carry a split separable particle
  const DE_FINITE_ROOT = new Map(); // root token -> [lemmas of separable verbs]
  for (const v of DE_VERBS.values()) {
    if (v.prefixType !== 'separable') continue;
    for (const f of [v.present3, v.praeteritum3, v.imperativeDu, deDuForm(v)]) {
      const root = low(f).split(' ')[0];
      if (!root) continue;
      if (!DE_FINITE_ROOT.has(root)) DE_FINITE_ROOT.set(root, []);
      DE_FINITE_ROOT.get(root).push(v.lemma);
    }
    // infinitive root (modal/zu contexts): anrufen -> rufen
    const rootInf = v.lemma.slice(v.prefix.length);
    if (!DE_FINITE_ROOT.has(rootInf)) DE_FINITE_ROOT.set(rootInf, []);
    if (!DE_FINITE_ROOT.get(rootInf).includes(v.lemma)) DE_FINITE_ROOT.get(rootInf).push(v.lemma);
  }

  // [lemma, comparative, superlative] — null comparative = not comparable
  const DE_ADJ_ROWS = [
    ['groß', 'größer', 'am größten'], ['klein', 'kleiner', 'am kleinsten'],
    ['gut', 'besser', 'am besten'], ['schlecht', 'schlechter', 'am schlechtesten'],
    ['viel', 'mehr', 'am meisten'], ['wenig', 'weniger', 'am wenigsten'],
    ['gern', 'lieber', 'am liebsten'], ['hoch', 'höher', 'am höchsten'],
    ['nah', 'näher', 'am nächsten'], ['alt', 'älter', 'am ältesten'],
    ['jung', 'jünger', 'am jüngsten'], ['stark', 'stärker', 'am stärksten'],
    ['schwach', 'schwächer', 'am schwächsten'], ['lang', 'länger', 'am längsten'],
    ['kurz', 'kürzer', 'am kürzesten'], ['warm', 'wärmer', 'am wärmsten'],
    ['kalt', 'kälter', 'am kältesten'], ['schnell', 'schneller', 'am schnellsten'],
    ['langsam', 'langsamer', 'am langsamsten'], ['wichtig', 'wichtiger', 'am wichtigsten'],
    ['interessant', 'interessanter', 'am interessantesten'], ['schwierig', 'schwieriger', 'am schwierigsten'],
    ['einfach', 'einfacher', 'am einfachsten'], ['teuer', 'teurer', 'am teuersten'],
    ['billig', 'billiger', 'am billigsten'], ['schön', 'schöner', 'am schönsten'],
    ['neu', 'neuer', 'am neuesten'], ['richtig', 'richtiger', 'am richtigsten'],
    ['falsch', 'falscher', 'am falschesten'], ['möglich', 'möglicher', 'am möglichsten'],
    ['zufrieden', 'zufriedener', 'am zufriedensten'], ['glücklich', 'glücklicher', 'am glücklichsten'],
    ['müde', 'müder', 'am müdesten'], ['krank', 'kränker', 'am kränksten'],
    ['gesund', 'gesünder', 'am gesündesten'], ['sicher', 'sicherer', 'am sichersten'],
    ['gefährlich', 'gefährlicher', 'am gefährlichsten'], ['bekannt', 'bekannter', 'am bekanntesten'],
    ['berühmt', 'berühmter', 'am berühmtesten'], ['modern', 'moderner', 'am modernsten'],
    ['praktisch', 'praktischer', 'am praktischsten'], ['natürlich', 'natürlicher', 'am natürlichsten'],
    ['früh', 'früher', 'am frühesten'], ['spät', 'später', 'am spätesten'],
    ['oft', 'öfter', 'am häufigsten'], ['bald', 'eher', 'am ehesten'],
    ['dunkel', 'dunkler', 'am dunkelsten'], ['hell', 'heller', 'am hellsten'],
    ['laut', 'lauter', 'am lautesten'], ['leise', 'leiser', 'am leisesten'],
    ['hart', 'härter', 'am härtesten'], ['weich', 'weicher', 'am weichsten'],
    ['leicht', 'leichter', 'am leichtesten'], ['schwer', 'schwerer', 'am schwersten'],
    ['bereit', null, null], ['täglich', null, null], ['schriftlich', null, null],
    ['mündlich', null, null], ['privat', null, null], ['beruflich', null, null],
    ['öffentlich', null, null], ['kaputt', null, null], ['schwanger', null, null],
    ['tot', null, null], ['einzig', null, null], ['letzte', null, null],
    ['nächste', null, null], ['erste', null, null], ['andere', null, null],
  ];
  const DE_ADJECTIVES = new Map(DE_ADJ_ROWS.map(([lemma, comparative, superlative]) => [
    lemma, { lemma, comparative, superlative, notComparable: !comparative },
  ]));

  const DE_FUNCTION = new Map();
  for (const w of ['und', 'oder', 'aber', 'denn', 'sondern', 'obwohl', 'weil', 'dass', 'wenn', 'als', 'während', 'bevor', 'nachdem', 'damit', 'sodass', 'ob', 'falls', 'bis', 'seitdem', 'sobald', 'indem']) DE_FUNCTION.set(w, 'conjunction');
  for (const w of ['mit', 'ohne', 'für', 'gegen', 'durch', 'um', 'an', 'auf', 'in', 'über', 'unter', 'vor', 'hinter', 'neben', 'zwischen', 'bei', 'nach', 'von', 'zu', 'aus', 'seit', 'wegen', 'trotz', 'statt', 'gegenüber', 'entlang']) DE_FUNCTION.set(w, 'preposition');
  for (const w of ['der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'eines', 'einem', 'einen', 'kein', 'keine']) DE_FUNCTION.set(w, 'article');
  for (const w of ['ich', 'du', 'er', 'sie', 'es', 'wir', 'ihr', 'mich', 'dich', 'sich', 'uns', 'euch', 'mir', 'dir', 'ihm', 'ihnen', 'man', 'jemand', 'niemand', 'etwas', 'nichts', 'alles', 'jeder', 'jede', 'jedes', 'dieser', 'diese', 'dieses', 'mein', 'dein', 'sein', 'ihr', 'unser', 'euer', 'welcher', 'welche', 'welches', 'wer', 'wen', 'wem', 'was']) DE_FUNCTION.set(w, 'pronoun');
  for (const w of ['nicht', 'auch', 'nur', 'schon', 'noch', 'sehr', 'so', 'zu', 'doch', 'ja', 'nein', 'vielleicht', 'wirklich', 'eigentlich', 'besonders', 'ziemlich', 'fast', 'beinahe', 'kaum', 'bereits', 'trotzdem', 'deshalb', 'deswegen', 'daher', 'außerdem', 'jedoch', 'sonst', 'dann', 'danach', 'davor', 'dabei', 'darauf', 'darüber', 'darum', 'hier', 'dort', 'oben', 'unten', 'innen', 'außen', 'heute', 'gestern', 'morgen', 'immer', 'nie', 'oft', 'selten', 'manchmal', 'bald', 'jetzt', 'gleich', 'sofort', 'plötzlich', 'zusammen', 'allein', 'gern', 'lieber', 'am', 'im', 'vom', 'zum', 'zur', 'beim', 'ans', 'ins', 'ums', 'bitte', 'danke']) {
    if (!DE_FUNCTION.has(w)) DE_FUNCTION.set(w, 'adverb');
  }

  // ── English tables ─────────────────────────────────────────────────────
  // [base, past, participle]
  const EN_VERB_ROWS = [
    ['be', 'was/were', 'been'], ['have', 'had', 'had'], ['do', 'did', 'done'],
    ['go', 'went', 'gone'], ['take', 'took', 'taken'], ['make', 'made', 'made'],
    ['come', 'came', 'come'], ['see', 'saw', 'seen'], ['know', 'knew', 'known'],
    ['get', 'got', 'got'], ['give', 'gave', 'given'], ['find', 'found', 'found'],
    ['think', 'thought', 'thought'], ['tell', 'told', 'told'], ['become', 'became', 'become'],
    ['leave', 'left', 'left'], ['feel', 'felt', 'felt'], ['put', 'put', 'put'],
    ['bring', 'brought', 'brought'], ['begin', 'began', 'begun'], ['keep', 'kept', 'kept'],
    ['hold', 'held', 'held'], ['write', 'wrote', 'written'], ['stand', 'stood', 'stood'],
    ['hear', 'heard', 'heard'], ['let', 'let', 'let'], ['mean', 'meant', 'meant'],
    ['set', 'set', 'set'], ['meet', 'met', 'met'], ['run', 'ran', 'run'],
    ['pay', 'paid', 'paid'], ['sit', 'sat', 'sat'], ['speak', 'spoke', 'spoken'],
    ['lie', 'lay', 'lain'], ['lead', 'led', 'led'], ['read', 'read', 'read'],
    ['grow', 'grew', 'grown'], ['lose', 'lost', 'lost'], ['fall', 'fell', 'fallen'],
    ['send', 'sent', 'sent'], ['build', 'built', 'built'], ['understand', 'understood', 'understood'],
    ['draw', 'drew', 'drawn'], ['break', 'broke', 'broken'], ['spend', 'spent', 'spent'],
    ['cut', 'cut', 'cut'], ['rise', 'rose', 'risen'], ['drive', 'drove', 'driven'],
    ['buy', 'bought', 'bought'], ['wear', 'wore', 'worn'], ['choose', 'chose', 'chosen'],
    ['eat', 'ate', 'eaten'], ['drink', 'drank', 'drunk'], ['sleep', 'slept', 'slept'],
    ['teach', 'taught', 'taught'], ['catch', 'caught', 'caught'], ['win', 'won', 'won'],
    ['forget', 'forgot', 'forgotten'], ['sing', 'sang', 'sung'], ['swim', 'swam', 'swum'],
    ['fly', 'flew', 'flown'], ['sell', 'sold', 'sold'], ['say', 'said', 'said'],
    ['die', 'died', 'died'], ['live', 'lived', 'lived'], ['play', 'played', 'played'],
    ['stop', 'stopped', 'stopped'], ['study', 'studied', 'studied'], ['watch', 'watched', 'watched'],
    ['work', 'worked', 'worked'], ['look', 'looked', 'looked'], ['turn', 'turned', 'turned'],
    ['pick', 'picked', 'picked'], ['carry', 'carried', 'carried'], ['try', 'tried', 'tried'],
    ['help', 'helped', 'helped'], ['ask', 'asked', 'asked'], ['answer', 'answered', 'answered'],
    ['listen', 'listened', 'listened'], ['wait', 'waited', 'waited'], ['depend', 'depended', 'depended'],
    ['belong', 'belonged', 'belonged'], ['apply', 'applied', 'applied'], ['talk', 'talked', 'talked'],
    ['deal', 'dealt', 'dealt'], ['check', 'checked', 'checked'], ['follow', 'followed', 'followed'],
    ['open', 'opened', 'opened'], ['close', 'closed', 'closed'], ['start', 'started', 'started'],
    ['finish', 'finished', 'finished'], ['travel', 'travelled', 'travelled'], ['visit', 'visited', 'visited'],
    ['arrive', 'arrived', 'arrived'], ['decide', 'decided', 'decided'], ['hope', 'hoped', 'hoped'],
    ['wish', 'wished', 'wished'], ['remember', 'remembered', 'remembered'], ['believe', 'believed', 'believed'],
    ['explain', 'explained', 'explained'], ['describe', 'described', 'described'], ['improve', 'improved', 'improved'],
    ['prepare', 'prepared', 'prepared'], ['practise', 'practised', 'practised'], ['practice', 'practiced', 'practiced'],
    ['cook', 'cooked', 'cooked'], ['clean', 'cleaned', 'cleaned'], ['wash', 'washed', 'washed'],
    ['dance', 'danced', 'danced'], ['smile', 'smiled', 'smiled'], ['laugh', 'laughed', 'laughed'],
    ['cry', 'cried', 'cried'], ['plan', 'planned', 'planned'], ['drop', 'dropped', 'dropped'],
    ['shop', 'shopped', 'shopped'], ['prefer', 'preferred', 'preferred'], ['allow', 'allowed', 'allowed'],
    ['agree', 'agreed', 'agreed'], ['enjoy', 'enjoyed', 'enjoyed'], ['invite', 'invited', 'invited'],
    ['join', 'joined', 'joined'], ['learn', 'learnt', 'learnt'], ['show', 'showed', 'shown'],
    ['throw', 'threw', 'thrown'], ['wake', 'woke', 'woken'], ['steal', 'stole', 'stolen'],
    ['hide', 'hid', 'hidden'], ['hit', 'hit', 'hit'], ['hurt', 'hurt', 'hurt'],
    ['cost', 'cost', 'cost'], ['shut', 'shut', 'shut'], ['hit', 'hit', 'hit'],
  ];
  const EN_VERBS = new Map();
  const EN_VERB_FORM = new Map();
  function enThird(base) {
    if (base === 'be') return 'is';
    if (base === 'have') return 'has';
    if (/(s|x|z|ch|sh|o)$/.test(base)) return `${base}es`;
    if (/[^aeiou]y$/.test(base)) return `${base.slice(0, -1)}ies`;
    return `${base}s`;
  }
  function enIng(base) {
    if (base.endsWith('ie')) return `${base.slice(0, -2)}ying`;
    if (/[^aeiou]e$/.test(base) && !/(ee|ye|oe)$/.test(base)) return `${base.slice(0, -1)}ing`;
    if (/^[^aeiou]*[aeiou][^aeiouwxy]$/.test(base) && base.length <= 5) return `${base}${base.slice(-1)}ing`;
    return `${base}ing`;
  }
  for (const [base, past, participle] of EN_VERB_ROWS) {
    if (EN_VERBS.has(base)) continue;
    const v = { lemma: base, base, past, participle, third: enThird(base), ing: enIng(base) };
    EN_VERBS.set(base, v);
    const add = (form, kind) => {
      for (const f of String(form || '').split('/')) {
        const k = low(f);
        if (k && !EN_VERB_FORM.has(k)) EN_VERB_FORM.set(k, { lemma: base, form: kind });
      }
    };
    add(base, 'base'); add(past, 'past'); add(participle, 'participle');
    add(v.third, 'third'); add(v.ing, 'ing');
  }
  // -ing of doubled-consonant verbs not covered by the short-word rule
  for (const [form, base] of [['running', 'run'], ['swimming', 'swim'], ['stopping', 'stop'], ['planning', 'plan'], ['shopping', 'shop'], ['dropping', 'drop'], ['preferring', 'prefer'], ['beginning', 'begin'], ['sitting', 'sit'], ['putting', 'put'], ['cutting', 'cut'], ['getting', 'get'], ['travelling', 'travel']]) {
    if (!EN_VERB_FORM.has(form)) EN_VERB_FORM.set(form, { lemma: base, form: 'ing' });
  }

  // [lemma, plural|null, countability] countability: countable|uncountable|both
  const EN_NOUN_ROWS = [
    ['family', 'families', 'countable'], ['table', 'tables', 'countable'],
    ['man', 'men', 'countable'], ['woman', 'women', 'countable'], ['child', 'children', 'countable'],
    ['person', 'people', 'countable'], ['life', 'lives', 'countable'], ['wife', 'wives', 'countable'],
    ['knife', 'knives', 'countable'], ['leaf', 'leaves', 'countable'], ['foot', 'feet', 'countable'],
    ['tooth', 'teeth', 'countable'], ['mouse', 'mice', 'countable'], ['goose', 'geese', 'countable'],
    ['city', 'cities', 'countable'], ['country', 'countries', 'countable'], ['company', 'companies', 'countable'],
    ['story', 'stories', 'countable'], ['day', 'days', 'countable'], ['key', 'keys', 'countable'],
    ['photo', 'photos', 'countable'], ['bus', 'buses', 'countable'], ['box', 'boxes', 'countable'],
    ['watch', 'watches', 'countable'], ['class', 'classes', 'countable'], ['dish', 'dishes', 'countable'],
    ['tomato', 'tomatoes', 'countable'], ['potato', 'potatoes', 'countable'], ['hero', 'heroes', 'countable'],
    ['information', null, 'uncountable'], ['advice', null, 'uncountable'], ['furniture', null, 'uncountable'],
    ['money', null, 'uncountable'], ['news', null, 'uncountable'], ['homework', null, 'uncountable'],
    ['knowledge', null, 'uncountable'], ['traffic', null, 'uncountable'], ['weather', null, 'uncountable'],
    ['equipment', null, 'uncountable'], ['luggage', null, 'uncountable'], ['bread', null, 'uncountable'],
    ['water', null, 'uncountable'], ['music', null, 'uncountable'], ['health', null, 'uncountable'],
    ['time', 'times', 'both'], ['work', 'works', 'both'], ['experience', 'experiences', 'both'],
    ['paper', 'papers', 'both'], ['glass', 'glasses', 'both'], ['chicken', 'chickens', 'both'],
    ['room', 'rooms', 'both'], ['hair', 'hairs', 'both'], ['light', 'lights', 'both'],
    ['house', 'houses', 'countable'], ['school', 'schools', 'countable'], ['book', 'books', 'countable'],
    ['friend', 'friends', 'countable'], ['teacher', 'teachers', 'countable'], ['student', 'students', 'countable'],
    ['job', 'jobs', 'countable'], ['car', 'cars', 'countable'], ['train', 'trains', 'countable'],
    ['ticket', 'tickets', 'countable'], ['journey', 'journeys', 'countable'], ['holiday', 'holidays', 'countable'],
    ['library', 'libraries', 'countable'], ['chef', 'chefs', 'countable'], ['gift', 'gifts', 'countable'],
    ['novel', 'novels', 'countable'], ['fabric', 'fabrics', 'countable'], ['check-in', 'check-ins', 'countable'],
    ['follow-up', 'follow-ups', 'countable'], ['mother-in-law', 'mothers-in-law', 'countable'],
    ['sheep', 'sheep', 'countable'], ['fish', 'fish', 'countable'], ['deer', 'deer', 'countable'],
    ['series', 'series', 'countable'], ['species', 'species', 'countable'],
    ['trousers', 'trousers', 'countable'], ['glasses', 'glasses', 'countable'],
    ['scissors', 'scissors', 'countable'], ['clothes', 'clothes', 'countable'],
  ];
  const EN_NOUNS = new Map();
  const EN_NOUN_FORM = new Map();
  for (const [lemma, plural, countability] of EN_NOUN_ROWS) {
    EN_NOUNS.set(lemma, { lemma, plural, countability });
    if (!EN_NOUN_FORM.has(lemma)) EN_NOUN_FORM.set(lemma, { lemma, form: 'singular' });
    if (plural && plural !== lemma && !EN_NOUN_FORM.has(plural)) EN_NOUN_FORM.set(plural, { lemma, form: 'plural' });
  }

  const EN_ADJ_ROWS = [
    ['big', 'bigger', 'biggest'], ['good', 'better', 'best'], ['bad', 'worse', 'worst'],
    ['far', 'farther', 'farthest'], ['happy', 'happier', 'happiest'], ['easy', 'easier', 'easiest'],
    ['busy', 'busier', 'busiest'], ['large', 'larger', 'largest'], ['nice', 'nicer', 'nicest'],
    ['safe', 'safer', 'safest'], ['hot', 'hotter', 'hottest'], ['thin', 'thinner', 'thinnest'],
    ['fat', 'fatter', 'fattest'], ['sad', 'sadder', 'saddest'], ['early', 'earlier', 'earliest'],
    ['late', 'later', 'latest'], ['much', 'more', 'most'], ['many', 'more', 'most'],
    ['little', 'less', 'least'], ['interesting', 'more interesting', 'most interesting'],
    ['important', 'more important', 'most important'], ['careful', 'more careful', 'most careful'],
    ['famous', 'more famous', 'most famous'], ['modern', 'more modern', 'most modern'],
    ['expensive', 'more expensive', 'most expensive'], ['comfortable', 'more comfortable', 'most comfortable'],
    ['difficult', 'more difficult', 'most difficult'], ['beautiful', 'more beautiful', 'most beautiful'],
    ['useful', 'more useful', 'most useful'], ['boring', 'more boring', 'most boring'],
    ['small', 'smaller', 'smallest'], ['old', 'older', 'oldest'], ['young', 'younger', 'youngest'],
    ['new', 'newer', 'newest'], ['fast', 'faster', 'fastest'], ['slow', 'slower', 'slowest'],
    ['strong', 'stronger', 'strongest'], ['weak', 'weaker', 'weakest'], ['long', 'longer', 'longest'],
    ['short', 'shorter', 'shortest'], ['high', 'higher', 'highest'], ['low', 'lower', 'lowest'],
    ['cheap', 'cheaper', 'cheapest'], ['actual', null, null], ['sensible', 'more sensible', 'most sensible'],
    ['sensitive', 'more sensitive', 'most sensitive'], ['ready', 'readier', 'readiest'],
    ['tired', 'more tired', 'most tired'], ['well-known', 'better-known', 'best-known'],
    ['perfect', null, null], ['unique', null, null], ['dead', null, null], ['main', null, null],
  ];
  const EN_ADJECTIVES = new Map(EN_ADJ_ROWS.map(([lemma, comparative, superlative]) => [
    lemma, { lemma, comparative, superlative, notComparable: !comparative },
  ]));
  const EN_ADJ_FORM = new Map();
  for (const a of EN_ADJECTIVES.values()) {
    if (a.comparative && !a.comparative.includes(' ')) EN_ADJ_FORM.set(a.comparative, { lemma: a.lemma, form: 'comparative' });
    if (a.superlative && !a.superlative.includes(' ')) EN_ADJ_FORM.set(a.superlative, { lemma: a.lemma, form: 'superlative' });
  }

  // [lemma, separability, note] separability:
  // separable (verb + object + particle allowed/required for pronouns),
  // inseparable (particle before object), three-part, intransitive.
  const EN_PHRASAL_ROWS = [
    ['look after', 'inseparable'], ['look for', 'inseparable'], ['look forward to', 'three-part'],
    ['look into', 'inseparable'], ['look up', 'separable'], ['put off', 'separable'],
    ['put on', 'separable'], ['turn on', 'separable'], ['turn off', 'separable'],
    ['pick up', 'separable'], ['give up', 'separable'], ['find out', 'separable'],
    ['bring up', 'separable'], ['take off', 'separable'], ['get up', 'intransitive'],
    ['get on with', 'three-part'], ['run out of', 'three-part'], ['come up with', 'three-part'],
    ['set up', 'separable'], ['carry on', 'intransitive'], ['go on', 'intransitive'],
    ['deal with', 'inseparable'], ['depend on', 'inseparable'], ['listen to', 'inseparable'],
    ['wait for', 'inseparable'], ['belong to', 'inseparable'], ['consist of', 'inseparable'],
    ['apply for', 'inseparable'], ['talk about', 'inseparable'], ['think about', 'inseparable'],
    ['agree with', 'inseparable'], ['pay for', 'inseparable'], ['ask for', 'inseparable'],
    ['get on', 'intransitive'], ['get off', 'inseparable'], ['get in', 'inseparable'],
    ['wake up', 'separable'], ['grow up', 'intransitive'], ['come back', 'intransitive'],
    ['go back', 'intransitive'], ['sit down', 'intransitive'], ['stand up', 'intransitive'],
    ['write down', 'separable'], ['fill in', 'separable'], ['hand in', 'separable'],
    ['throw away', 'separable'], ['try on', 'separable'], ['take part in', 'three-part'],
    ['look out for', 'three-part'], ['put up with', 'three-part'], ['get rid of', 'three-part'],
  ];
  const EN_PHRASAL = new Map(EN_PHRASAL_ROWS.map(([lemma, separability]) => {
    const parts = lemma.split(' ');
    const verb = EN_VERBS.get(parts[0]);
    return [lemma, {
      lemma, separability, particles: parts.slice(1),
      past: verb ? `${verb.past} ${parts.slice(1).join(' ')}` : '',
      participle: verb ? `${verb.participle} ${parts.slice(1).join(' ')}` : '',
    }];
  }));

  const EN_FUNCTION = new Map();
  for (const w of ['the', 'a', 'an']) EN_FUNCTION.set(w, 'article');
  for (const w of ['and', 'but', 'or', 'if', 'when', 'because', 'although', 'though', 'while', 'unless', 'until', 'since', 'so', 'as']) EN_FUNCTION.set(w, 'conjunction');
  for (const w of ['in', 'on', 'at', 'for', 'with', 'without', 'about', 'of', 'to', 'from', 'by', 'over', 'under', 'between', 'through', 'during', 'before', 'after', 'into', 'out', 'off', 'up', 'down', 'per', 'via']) EN_FUNCTION.set(w, 'preposition');
  for (const w of ['i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them', 'my', 'your', 'his', 'its', 'our', 'their', 'this', 'that', 'these', 'those', 'who', 'whom', 'which', 'what', 'someone', 'anyone', 'everyone', 'nobody', 'something', 'anything', 'everything', 'nothing']) EN_FUNCTION.set(w, 'pronoun');
  for (const w of ['not', 'very', 'too', 'also', 'just', 'only', 'even', 'still', 'already', 'yet', 'however', 'therefore', 'moreover', 'meanwhile', 'otherwise', 'instead', 'perhaps', 'maybe', 'really', 'quite', 'rather', 'almost', 'nearly', 'always', 'never', 'often', 'sometimes', 'usually', 'now', 'then', 'here', 'there']) EN_FUNCTION.set(w, 'adverb');
  // auxiliaries/modals are not lexical save targets on their own
  for (const w of ['will', 'would', 'can', 'could', 'shall', 'should', 'may', 'might', 'must', 'ought']) EN_FUNCTION.set(w, 'function');

  const EN_FALSE_FRIENDS = {
    actual: 'means "real/true", not "current" (aktuell = current)',
    eventually: 'means "in the end", not "possibly" (eventuell = possibly)',
    sensible: 'means "reasonable", not "sensitive" (sensibel = sensitive)',
    library: 'means "Bibliothek", not "bookshop" (Buchhandlung)',
    chef: 'means "cook", not "boss" (Chef = boss/manager)',
    gift: 'means "present", not "poison" (Gift = poison)',
    handy: 'means "useful/convenient", not "mobile phone" (Handy)',
    become: 'means "werden", not "bekommen" (get/receive)',
    fabric: 'means "cloth", not "factory" (Fabrik)',
    novel: 'means "Roman" (book), not "new"',
    control: 'means "steuern/beherrschen"; "kontrollieren" is usually check',
  };

  function isFunctionWord(word, lang) {
    const l = normLang(lang);
    const w = low(word);
    if (!w) return false;
    if (l === 'de') return DE_FUNCTION.has(w);
    if (l === 'en') return EN_FUNCTION.has(w);
    return false;
  }
  function functionPos(word, lang) {
    const l = normLang(lang);
    const w = low(word);
    if (l === 'de') return DE_FUNCTION.get(w) || '';
    if (l === 'en') return EN_FUNCTION.get(w) || '';
    return '';
  }

  /** Tokenise keeping contractions and hyphenated words whole (EN) and
   *  clause punctuation as break markers (DE separable detection). */
  function tokenize(text, lang) {
    const l = normLang(lang) || 'de';
    const raw = String(text || '');
    if (l === 'en') {
      return (raw.toLowerCase().match(/[a-z]+(?:['’][a-z]+)?(?:-[a-z]+)*/g) || []);
    }
    return raw.toLowerCase()
      .replace(/[.!?…]+/g, ' __sb__ ')
      .replace(/[,;:]+/g, ' __cb__ ')
      .replace(/[^a-zäöüß\-_]/gi, ' ')
      .split(/\s+/).filter(Boolean);
  }

  const EN_CONTRACTIONS = {
    "don't": 'do', "doesn't": 'do', "didn't": 'do', "can't": 'can', "cannot": 'can',
    "won't": 'will', "isn't": 'be', "aren't": 'be', "wasn't": 'be', "weren't": 'be',
    "haven't": 'have', "hasn't": 'have', "hadn't": 'have', "it's": 'it', "i'm": 'i',
    "we're": 'we', "they're": 'they', "you're": 'you', "i've": 'have', "we've": 'have',
    "i'll": 'will', "we'll": 'will', "let's": 'let', "that's": 'that', "there's": 'there',
  };

  /** A surface that is only a fragment of a contraction/hyphenated word in
   *  context (don / t / well in well-known) must never be saved alone. */
  function isFragment(surface, context, lang) {
    const s = low(surface);
    const ctx = low(context);
    if (!s) return true;
    if (/^['’\-]|['’\-]$/.test(s)) return true;
    if (s.length === 1 && !['a', 'i'].includes(s)) return true;
    if (!ctx) return false;
    const l = normLang(lang);
    if (l === 'en') {
      const toks = tokenize(ctx, 'en');
      if (toks.includes(s)) return false;
      for (const t of toks) {
        if ((t.includes("'") || t.includes('’') || t.includes('-')) && t.split(/['’\-]/).includes(s)) return true;
      }
      return false;
    }
    // German: fragment of a longer token in context (appen in happen-like cuts)
    const toks = tokenize(ctx, 'de').filter((t) => !t.startsWith('__'));
    if (toks.includes(s)) return false;
    return toks.some((t) => t.length > s.length + 2 && (t.startsWith(s) || t.endsWith(s)));
  }

  // ── resolution ─────────────────────────────────────────────────────────
  function baseResult(surface, context, opts) {
    const lang = normLang(opts.lang || opts.subject, opts.certification);
    return {
      word: norm(surface), lemma: norm(surface), surface: norm(surface),
      context: norm(context).slice(0, 500), lang,
      certification: normCert(lang, opts.certification),
      level: String(opts.level || 'B1').toUpperCase(),
      pos: '', type: '', verified: false, saveable: false, lemmaUncertain: true,
      reunified: false, senseKey: norm(opts.senseKey || ''), source: 'local',
      confidence: 0, reason: 'unverified',
    };
  }
  function finish(r, patch) {
    Object.assign(r, patch);
    r.word = r.lemma;
    r.type = r.pos;
    if (r.verified && !FUNCTION_POS.has(r.pos) && r.pos !== 'adverb') r.saveable = true;
    if (r.pos === 'adverb' && r.verified && r.lexical) r.saveable = true;
    r.lemmaUncertain = !r.verified;
    return r;
  }
  function deVerbPatch(v, extra) {
    return Object.assign({
      lemma: v.displayLemma, pos: 'verb', verified: true, confidence: 1,
      reflexive: v.reflexive, prefix: v.prefix, prefixType: v.prefixType,
      forms: {
        infinitive: v.lemma, present3: v.present3, praeteritum3: v.praeteritum3,
        participle: v.participle, aux: v.aux, imperativeDu: v.imperativeDu,
        zuInfinitive: v.zuInfinitive, prefix: v.prefix, prefixType: v.prefixType,
        reflexive: v.reflexive,
      },
      reason: '',
    }, extra || {});
  }
  function deNounPatch(n, extra) {
    return Object.assign({
      lemma: n.lemma, pos: 'noun', verified: true, confidence: 1,
      article: n.article, gender: n.gender, plural: n.plural, pluralForm: n.plural,
      pluralOnly: !!n.pluralOnly, noPlural: !!n.noPlural,
      forms: { article: n.article, gender: n.gender, plural: n.plural, pluralOnly: !!n.pluralOnly, noPlural: !!n.noPlural },
      reason: '',
    }, extra || {});
  }

  function deAdjFromForm(s) {
    // declined / comparative adjective surface -> lemma (großen, größere)
    const endings = ['sten', 'stem', 'ster', 'stes', 'ste', 'eren', 'erem', 'erer', 'eres', 'ere', 'en', 'em', 'er', 'es', 'e'];
    for (const a of DE_ADJECTIVES.values()) {
      if (s === a.lemma) return { adj: a, form: 'base' };
      const compStem = a.comparative ? a.comparative.replace(/er$/, '') : '';
      for (const suf of endings) {
        if (s.length > suf.length + 2 && s.endsWith(suf)) {
          const stem = s.slice(0, -suf.length);
          if (stem === a.lemma) return { adj: a, form: 'declined' };
          if (compStem && (stem === compStem || stem === a.comparative)) return { adj: a, form: 'comparative-declined' };
        }
      }
      if (a.comparative && s === a.comparative) return { adj: a, form: 'comparative' };
      if (a.superlative && s === a.superlative.replace(/^am /, '')) return { adj: a, form: 'superlative' };
    }
    return null;
  }

  function resolveDe(surface, context, opts) {
    const r = baseResult(surface, context, opts);
    const surf = norm(surface);
    const s = low(surf);
    const ctx = norm(context);
    const tokens = tokenize(ctx, 'de');
    const plain = tokens.filter((t) => !t.startsWith('__'));
    if (!s || isJunkText(surf) || isFragment(surf, ctx, 'de')) {
      return finish(r, { pos: 'function', reason: 'fragment_or_junk' });
    }
    // 1) function words first — obwohl/mit/die/man are never verb lemmas.
    //    (Capitalised sentence-initial forms keep their function POS.)
    if (DE_FUNCTION.has(s) && !DE_NOUNS.has(s) && !DE_VERBS.has(s)) {
      // …unless the context proves a separable particle use (handled below
      // when the clicked token is the particle of a known split verb).
      const asParticle = DE_VERB_ROWS.some((row) => row[5] === s && row[6] === 'separable'
        && plain.some((t) => (DE_FINITE_ROOT.get(t) || []).some((lem) => DE_VERBS.get(lem)?.prefix === s)));
      if (!asParticle) {
        return finish(r, { lemma: s, pos: DE_FUNCTION.get(s), verified: true, confidence: 1, reason: 'function_word' });
      }
    }
    // 2) separable split in context: finite root … particle (clause-final),
    //    or clicked particle with its finite root earlier in the clause.
    const split = findDeSplit(s, tokens);
    if (split) {
      const v = split.verb;
      const reflexive = v.reflexive && plain.some((t) => ['sich', 'mich', 'dich', 'uns', 'euch'].includes(t));
      return finish(r, deVerbPatch(v, { reunified: true, reflexive: v.reflexive, reflexiveInContext: reflexive }));
    }
    // 3) capitalised surface: noun (lemma/plural/declined/compound) or
    //    sentence-initial adjective — never a finite verb.
    if (isCap(surf)) {
      const adjHit = deAdjFromForm(s);
      const nounHit = DE_NOUN_FORM.get(s);
      const sentenceInitial = !ctx || low(ctx).startsWith(s);
      if (adjHit && (!nounHit || sentenceInitial) && adjHit.form !== 'base') {
        const a = adjHit.adj;
        return finish(r, { lemma: a.lemma, pos: 'adjective', verified: true, confidence: 1, comparative: a.comparative, superlative: a.superlative, notComparable: a.notComparable, forms: { comparative: a.comparative, superlative: a.superlative, notComparable: a.notComparable }, reason: '' });
      }
      if (nounHit) {
        const amb = DE_AMBIGUOUS_NOUNS[s] || DE_AMBIGUOUS_NOUNS[low(nounHit.lemma)];
        const n = DE_NOUNS.get(low(nounHit.lemma));
        if (amb) {
          const chosen = amb.find((c) => c.senseKey === r.senseKey)
            || amb.find((c) => c.hints.some((h) => low(ctx).includes(h)));
          if (!chosen) {
            return finish(r, deNounPatch(n, { verified: false, confidence: 0.5, reason: 'ambiguous_sense', senseCandidates: amb.map((c) => c.senseKey) }));
          }
          return finish(r, deNounPatch({ ...n, article: chosen.article, gender: chosen.gender, plural: chosen.plural }, { senseKey: chosen.senseKey }));
        }
        return finish(r, deNounPatch(n, { surfaceForm: nounHit.form }));
      }
      // compound noun: gender/plural from last component when known
      const comp = deCompoundNoun(surf);
      if (comp) return finish(r, deNounPatch(comp, { compound: true }));
      if (adjHit) {
        const a = adjHit.adj;
        return finish(r, { lemma: a.lemma, pos: 'adjective', verified: true, confidence: 1, comparative: a.comparative, superlative: a.superlative, notComparable: a.notComparable, forms: { comparative: a.comparative, superlative: a.superlative, notComparable: a.notComparable }, reason: '' });
      }
      // unknown capitalised token: noun-like but unverified (no article/plural)
      return finish(r, { lemma: cap(surf), pos: 'noun', verified: false, confidence: 0.3, reason: 'noun_unverified' });
    }
    // 4) verb forms (infinitive/finite/praeteritum/participle/imperative/zu)
    const vf = DE_VERB_FORM.get(s);
    if (vf) {
      const v = DE_VERBS.get(vf.lemma);
      return finish(r, deVerbPatch(v, { surfaceForm: vf.form, reunified: vf.form.includes('glued') || vf.form === 'zu-infinitive' }));
    }
    // reflexive pronoun + infinitive clicked as one surface ("sich freuen")
    if (s.startsWith('sich ')) {
      const v = DE_VERBS.get(s.slice(5));
      if (v) return finish(r, deVerbPatch(v, {}));
    }
    // 5) adjectives (base/declined/comparative/superlative)
    const adjHit = deAdjFromForm(s);
    if (adjHit) {
      const a = adjHit.adj;
      return finish(r, { lemma: a.lemma, pos: 'adjective', verified: true, confidence: 1, comparative: a.comparative, superlative: a.superlative, notComparable: a.notComparable, forms: { comparative: a.comparative, superlative: a.superlative, notComparable: a.notComparable }, reason: '', surfaceForm: adjHit.form });
    }
    // 6) lower-case noun lemma typed without capital: still a noun, but the
    //    surface is mis-capitalised — verified lemma, corrected display.
    if (DE_NOUNS.has(s)) return finish(r, deNounPatch(DE_NOUNS.get(s), { surfaceForm: 'lowercase' }));
    // 7) unknown: fail closed. No invented infinitive (kinden/obwohlen…).
    return finish(r, { lemma: s, pos: opts.pos ? normPos(opts.pos) : '', verified: false, confidence: 0, reason: 'unverified' });
  }

  function deCompoundNoun(surf) {
    const s = low(surf);
    let best = null;
    for (const [k, n] of DE_NOUNS) {
      if (k.length >= 4 && s.endsWith(k) && s.length > k.length + 2) {
        if (!best || k.length > best.k.length) best = { k, n };
      }
    }
    if (!best) return null;
    const lemma = cap(surf);
    // plural of compound follows last component's plural pattern
    let plural = null;
    if (best.n.plural && !best.n.noPlural) {
      const stemPart = lemma.slice(0, lemma.length - best.n.lemma.length);
      plural = stemPart + best.n.plural;
    }
    return { lemma, article: best.n.article, gender: best.n.gender, plural, noPlural: best.n.noPlural, pluralOnly: false };
  }

  /** Find split separable lemma for clicked token s in tokenised context.
   *  Returns {lemma, verb} — verb may be derived from a verified root
   *  (ansprechen = an + sprechen) with fully derived principal parts. */
  function findDeSplit(s, tokens) {
    const plain = tokens.filter((t) => !t.startsWith('__'));
    const particleFinal = (particle) => {
      // clause-final particle; comma/semicolon after it is fine
      // ("schlägt vor, ein Picknick…"), particle+article without break is
      // preposition use ("mit dem Bus").
      for (let i = 0; i < tokens.length; i++) {
        if (tokens[i] !== particle) continue;
        const next = tokens[i + 1] || '';
        if (!next || next.startsWith('__')) return true;
        if (['der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer'].includes(next)) continue;
        if (['und', 'oder', 'aber', 'denn', 'bitte', 'mal', 'noch', 'auch', 'nicht', 'nur', 'schon', 'heute', 'morgen'].includes(next)) return true;
      }
      return false;
    };
    const derive = (prefix, rootLemma) => {
      const root = DE_VERBS.get(rootLemma);
      if (!root || root.prefixType === 'separable') return null;
      const lemma = `${prefix}${rootLemma}`;
      if (DE_VERBS.has(lemma)) return { lemma, verb: DE_VERBS.get(lemma) };
      const rootPart = root.participle.startsWith('ge') ? root.participle : `ge${root.participle}`;
      const verb = {
        lemma, present3: `${low(root.present3).split(' ')[0]} ${prefix}`,
        praeteritum3: `${low(root.praeteritum3).split(' ')[0]} ${prefix}`,
        participle: `${prefix}${rootPart}`, aux: root.aux, prefix,
        prefixType: 'separable', reflexive: root.reflexive,
        imperativeDu: root.imperativeDu ? `${root.imperativeDu} ${prefix}` : '',
        zuInfinitive: `${prefix}zu${rootLemma}`, displayLemma: root.reflexive ? `sich ${lemma}` : lemma,
      };
      return { lemma, verb };
    };
    const GENERIC_PREFIXES = ['zurück', 'zusammen', 'vorbei', 'weiter', 'statt', 'fern', 'teil', 'nach', 'fest', 'mit', 'auf', 'aus', 'ein', 'vor', 'bei', 'weg', 'los', 'her', 'hin', 'an', 'ab', 'zu', 'durch'];
    // clicked finite root, particle later in same clause
    const rootLemmas = DE_FINITE_ROOT.get(s) || [];
    for (const lemma of rootLemmas) {
      const v = DE_VERBS.get(lemma);
      if (!v || v.prefixType !== 'separable') continue;
      if (plain.indexOf(v.prefix) > plain.indexOf(s) && particleFinal(v.prefix)) return { lemma, verb: v };
    }
    // derived: clicked finite form of a known root + generic particle
    const vf = DE_VERB_FORM.get(s);
    if (vf && ['present3', 'present2', 'present1', 'praeteritum3', 'imperative', 'infinitive'].includes(vf.form)) {
      for (const prefix of GENERIC_PREFIXES) {
        if (plain.indexOf(prefix) > plain.indexOf(s) && particleFinal(prefix)) {
          const hit = derive(prefix, vf.lemma);
          if (hit) return hit;
        }
      }
    }
    // clicked particle, finite root earlier
    if (DE_SEPARABLE_PREFIXES.includes(s) && particleFinal(s)) {
      for (let i = plain.length - 1; i >= 0; i--) {
        if (plain[i] === s) continue;
        const lemmas = DE_FINITE_ROOT.get(plain[i]) || [];
        const hit = lemmas.find((lem) => DE_VERBS.get(lem)?.prefix === s);
        if (hit && plain.indexOf(s) > i) return { lemma: hit, verb: DE_VERBS.get(hit) };
        const rootForm = DE_VERB_FORM.get(plain[i]);
        if (rootForm && GENERIC_PREFIXES.includes(s) && plain.indexOf(s) > i) {
          const derived = derive(s, rootForm.lemma);
          if (derived) return derived;
        }
      }
    }
    return null;
  }

  function enVerbPatch(v, extra) {
    return Object.assign({
      lemma: v.lemma, pos: 'verb', verified: true, confidence: 1,
      forms: { base: v.base, past: v.past, participle: v.participle, third: v.third, ing: v.ing },
      reason: '',
    }, extra || {});
  }
  function enNounPatch(n, extra) {
    return Object.assign({
      lemma: n.lemma, pos: 'noun', verified: true, confidence: 1,
      plural: n.plural, pluralForm: n.plural, countability: n.countability,
      forms: { plural: n.plural, countability: n.countability }, reason: '',
    }, extra || {});
  }

  function findEnPhrasal(s, tokens) {
    // returns lemma when clicked token participates in a known phrasal verb
    for (const [lemma, ph] of EN_PHRASAL) {
      const parts = lemma.split(' ');
      const verbForms = new Set();
      const v = EN_VERBS.get(parts[0]);
      if (v) { verbForms.add(v.base); verbForms.add(v.third); verbForms.add(v.ing); String(v.past).split('/').forEach((f) => verbForms.add(f)); String(v.participle).split('/').forEach((f) => verbForms.add(f)); }
      const clickedIsVerb = verbForms.has(s);
      const clickedIsParticle = parts.slice(1).includes(s);
      if (!clickedIsVerb && !clickedIsParticle) continue;
      for (let i = 0; i < tokens.length; i++) {
        if (!verbForms.has(tokens[i])) continue;
        const rest = parts.slice(1);
        // inseparable / three-part / intransitive: particles follow directly
        if (rest.every((p, k) => tokens[i + 1 + k] === p)) return lemma;
        // separable: verb + object (pronoun/noun phrase) + particle
        if (ph.separability === 'separable' && rest.length === 1) {
          for (let j = i + 1; j <= Math.min(tokens.length - 1, i + 4); j++) {
            if (tokens[j] === rest[0] && j > i + 1) return lemma;
          }
        }
      }
    }
    return null;
  }

  function resolveEn(surface, context, opts) {
    const r = baseResult(surface, context, opts);
    const surf = norm(surface);
    const s = low(surf).replace(/’/g, "'");
    const ctx = norm(context);
    const tokens = tokenize(ctx, 'en').map((t) => t.replace(/’/g, "'"));
    if (!s || isJunkText(surf) || isFragment(surf, ctx, 'en')) {
      return finish(r, { pos: 'function', reason: 'fragment_or_junk' });
    }
    if (EN_CONTRACTIONS[s]) {
      return finish(r, { lemma: EN_CONTRACTIONS[s], pos: 'function', verified: true, confidence: 1, reason: 'contraction' });
    }
    // phrasal verbs before single-word function/verb handling
    const phrasal = tokens.length ? findEnPhrasal(s, tokens) : (EN_PHRASAL.has(s) ? s : null);
    if (phrasal) {
      const ph = EN_PHRASAL.get(phrasal);
      return finish(r, {
        lemma: phrasal, pos: 'phrasal verb', verified: true, confidence: 1, reunified: true,
        separability: ph.separability,
        forms: { base: phrasal, past: ph.past, participle: ph.participle, separability: ph.separability },
        reason: '',
      });
    }
    if (EN_PHRASAL.has(s)) {
      const ph = EN_PHRASAL.get(s);
      return finish(r, { lemma: s, pos: 'phrasal verb', verified: true, confidence: 1, separability: ph.separability, forms: { base: s, past: ph.past, participle: ph.participle, separability: ph.separability }, reason: '' });
    }
    const posHint = normPos(opts.pos || '');
    const idx = tokens.indexOf(s);
    const prev = idx > 0 ? tokens[idx - 1] : '';
    const next = idx >= 0 ? (tokens[idx + 1] || '') : '';
    // ambiguous verb/noun surfaces decided by context, never by suffix alone
    const ambiguous = {
      lives: { verb: 'live', noun: 'life' }, leaves: { verb: 'leave', noun: 'leaf' },
      lies: { verb: 'lie', noun: null }, watches: { verb: 'watch', noun: 'watch' },
      works: { verb: 'work', noun: 'work' }, glasses: { verb: null, noun: 'glass' },
    };
    if (ambiguous[s] && !posHint) {
      const subjectPrev = ['he', 'she', 'it', 'who', 'that'].includes(prev);
      const possPrev = ['their', 'his', 'her', 'our', 'your', 'my', 'the', 'these', 'those', 'many', 'few', 'two', 'three'].includes(prev);
      if (subjectPrev && ambiguous[s].verb) return finish(r, enVerbPatch(EN_VERBS.get(ambiguous[s].verb), { surfaceForm: 'third' }));
      if (possPrev && ambiguous[s].noun && EN_NOUNS.has(ambiguous[s].noun)) return finish(r, enNounPatch(EN_NOUNS.get(ambiguous[s].noun), { surfaceForm: 'plural' }));
      if (idx >= 0) return finish(r, { lemma: s, pos: '', verified: false, confidence: 0.4, reason: 'ambiguous_pos' });
    }
    if (EN_FUNCTION.has(s) && !EN_VERBS.has(s) && !EN_NOUNS.has(s)) {
      return finish(r, { lemma: s, pos: EN_FUNCTION.get(s), verified: true, confidence: 1, reason: 'function_word' });
    }
    // reliable POS hint wins over heuristics (family/table noun, give verb)
    if (posHint === 'noun' && EN_NOUNS.has(s)) return finish(r, enNounPatch(EN_NOUNS.get(s), {}));
    if (posHint === 'verb' && EN_VERBS.has(s)) return finish(r, enVerbPatch(EN_VERBS.get(s), {}));
    if (posHint === 'adjective' && EN_ADJECTIVES.has(s)) {
      const a = EN_ADJECTIVES.get(s);
      return finish(r, { lemma: s, pos: 'adjective', verified: true, confidence: 1, comparative: a.comparative, superlative: a.superlative, notComparable: a.notComparable, forms: { comparative: a.comparative, superlative: a.superlative, notComparable: a.notComparable }, reason: '' });
    }
    // noun plural / singular before verb -s stripping (men, wives, children)
    const nf = EN_NOUN_FORM.get(s);
    const vf = EN_VERB_FORM.get(s);
    if (nf && nf.form === 'plural' && (!vf || ['the', 'these', 'those', 'many', 'few', 'their', 'his', 'her', 'our', 'your', 'my'].includes(prev))) {
      return finish(r, enNounPatch(EN_NOUNS.get(nf.lemma), { surfaceForm: 'plural' }));
    }
    if (vf) {
      // base form after modal/to is a verb even if also a noun (work, watch)
      return finish(r, enVerbPatch(EN_VERBS.get(vf.lemma), { surfaceForm: vf.form }));
    }
    if (nf) return finish(r, enNounPatch(EN_NOUNS.get(nf.lemma), { surfaceForm: nf.form }));
    if (s === 'more' || s === 'most') {
      const nextNoun = EN_NOUN_FORM.get(next);
      const lemma = nextNoun && nextNoun.form === 'singular' && EN_NOUNS.get(nextNoun.lemma)?.countability !== 'countable' ? 'much'
        : nextNoun ? 'many' : null;
      if (!lemma) return finish(r, { lemma: s, pos: 'adjective', verified: false, confidence: 0.4, reason: 'ambiguous_pos' });
      const a = EN_ADJECTIVES.get(lemma);
      return finish(r, { lemma, pos: 'adjective', verified: true, confidence: 1, comparative: a.comparative, superlative: a.superlative, notComparable: false, forms: { comparative: a.comparative, superlative: a.superlative, notComparable: false }, reason: '', surfaceForm: s === 'more' ? 'comparative' : 'superlative' });
    }
    const af = EN_ADJ_FORM.get(s);
    if (af) {
      const a = EN_ADJECTIVES.get(af.lemma);
      return finish(r, { lemma: af.lemma, pos: 'adjective', verified: true, confidence: 1, comparative: a.comparative, superlative: a.superlative, notComparable: a.notComparable, forms: { comparative: a.comparative, superlative: a.superlative, notComparable: a.notComparable }, reason: '', surfaceForm: af.form });
    }
    if (EN_ADJECTIVES.has(s)) {
      const a = EN_ADJECTIVES.get(s);
      return finish(r, { lemma: s, pos: 'adjective', verified: true, confidence: 1, comparative: a.comparative, superlative: a.superlative, notComparable: a.notComparable, forms: { comparative: a.comparative, superlative: a.superlative, notComparable: a.notComparable }, reason: '', falseFriend: EN_FALSE_FRIENDS[s] || '' });
    }
    // regular derivation only onto an attested base (making->make is in the
    // table; unknown stems stay unverified instead of inventing a lemma)
    const derived = enDeriveRegular(s);
    if (derived) return finish(r, derived);
    return finish(r, { lemma: s, pos: posHint || '', verified: false, confidence: 0, reason: 'unverified', falseFriend: EN_FALSE_FRIENDS[s] || '' });
  }

  function enDeriveRegular(s) {
    const candidates = [];
    if (s.endsWith('ing') && s.length > 5) {
      const stem = s.slice(0, -3);
      candidates.push(stem, `${stem}e`, /([bdgmnprt])\1$/.test(stem) ? stem.slice(0, -1) : '');
    }
    if (s.endsWith('ed') && s.length > 4) {
      const stem = s.slice(0, -2);
      candidates.push(stem, `${stem}e`, /[^aeiou]i$/.test(stem) ? `${stem.slice(0, -1)}y` : '', /([bdgmnprt])\1$/.test(stem) ? stem.slice(0, -1) : '');
    }
    if (s.endsWith('ies') && s.length > 4) candidates.push(`${s.slice(0, -3)}y`);
    if (/(sses|shes|ches|xes|zzes)$/.test(s)) candidates.push(s.slice(0, -2));
    if (s.endsWith('s') && !/(ss|us|is|ous|ics|news)$/.test(s)) candidates.push(s.slice(0, -1));
    for (const c of candidates) {
      if (!c) continue;
      if (EN_VERBS.has(c)) return enVerbPatch(EN_VERBS.get(c), { surfaceForm: 'derived' });
      if (EN_NOUNS.has(c)) return enNounPatch(EN_NOUNS.get(c), { surfaceForm: 'derived' });
    }
    return null;
  }

  /**
   * Resolve a clicked surface in context to a verified lemma/POS/forms, or
   * fail closed (lemmaUncertain, saveable=false).
   */
  function resolveSurface(surface, context, opts) {
    const o = opts || {};
    const lang = normLang(o.lang || o.subject, o.certification);
    // multiword lemma typed/clicked as a whole (phrasal verb, sich + verb)
    const surf = norm(surface);
    if (lang === 'en') return resolveEn(surf, context, o);
    if (lang === 'de') return resolveDe(surf, context, o);
    const r = baseResult(surf, context, o);
    return finish(r, { reason: 'unsupported_language' });
  }

  // ── entry validation ───────────────────────────────────────────────────
  function entryLemma(e) { return norm(e?.lemma || e?.word || ''); }
  function entryTranslation(e) {
    if (!e) return '';
    if (typeof e.translation === 'string' && e.translation.trim()) return e.translation.trim();
    const t = e.translations;
    if (t && typeof t === 'object') {
      for (const v of Object.values(t)) if (typeof v === 'string' && v.trim()) return v.trim();
    }
    for (const k of Object.keys(e)) {
      if (/^(translation_|definition_)/.test(k) && typeof e[k] === 'string' && e[k].trim()) return e[k].trim();
    }
    return '';
  }
  function formsOf(e) { return (e && typeof e.forms === 'object' && e.forms) || {}; }

  /** Fill missing forms/article/plural from local tables when lemma+POS known. */
  function enrichEntry(entry) {
    const e = { ...(entry || {}) };
    const lang = normLang(e.lang || e.sourceLang || e.subject, e.certification);
    e.lang = lang;
    e.certification = normCert(lang, e.certification);
    e.level = String(e.level || e.sourceLevel || 'B1').toUpperCase();
    e.lemma = entryLemma(e);
    e.word = e.lemma;
    e.pos = normPos(e.pos || e.type || '');
    e.type = e.pos;
    e.forms = { ...formsOf(e) };
    const lemmaLow = low(e.lemma).replace(/^sich\s+/, '');
    if (lang === 'de' && e.pos === 'noun' && DE_NOUNS.has(lemmaLow)) {
      const n = DE_NOUNS.get(lemmaLow);
      e.article = e.article || n.article; e.gender = e.gender || n.gender;
      if (e.plural == null && e.pluralForm == null) { e.plural = n.plural; e.pluralForm = n.plural; }
      e.pluralOnly = e.pluralOnly ?? n.pluralOnly; e.noPlural = e.noPlural ?? n.noPlural;
      e.forms = { article: e.article, gender: e.gender, plural: e.plural ?? e.pluralForm, pluralOnly: !!e.pluralOnly, noPlural: !!e.noPlural, ...e.forms };
      e.locallyVerified = true;
    }
    if (lang === 'de' && e.pos === 'verb' && DE_VERBS.has(lemmaLow)) {
      const v = DE_VERBS.get(lemmaLow);
      e.reflexive = e.reflexive ?? v.reflexive; e.prefix = e.prefix ?? v.prefix; e.prefixType = e.prefixType || v.prefixType;
      e.forms = { infinitive: v.lemma, present3: v.present3, praeteritum3: v.praeteritum3, participle: v.participle, aux: v.aux, imperativeDu: v.imperativeDu, zuInfinitive: v.zuInfinitive, prefix: v.prefix, prefixType: v.prefixType, reflexive: v.reflexive, ...e.forms };
      e.locallyVerified = true;
    }
    if (lang === 'de' && e.pos === 'adjective' && DE_ADJECTIVES.has(lemmaLow)) {
      const a = DE_ADJECTIVES.get(lemmaLow);
      e.comparative = e.comparative ?? a.comparative; e.superlative = e.superlative ?? a.superlative;
      e.notComparable = e.notComparable ?? a.notComparable;
      e.forms = { comparative: e.comparative, superlative: e.superlative, notComparable: !!e.notComparable, ...e.forms };
      e.locallyVerified = true;
    }
    if (lang === 'en' && e.pos === 'noun' && EN_NOUNS.has(lemmaLow)) {
      const n = EN_NOUNS.get(lemmaLow);
      if (e.plural == null && e.pluralForm == null) { e.plural = n.plural; e.pluralForm = n.plural; }
      e.countability = e.countability || n.countability;
      e.forms = { plural: e.plural ?? e.pluralForm, countability: e.countability, ...e.forms };
      e.locallyVerified = true;
    }
    if (lang === 'en' && (e.pos === 'verb') && EN_VERBS.has(lemmaLow)) {
      const v = EN_VERBS.get(lemmaLow);
      e.forms = { base: v.base, past: v.past, participle: v.participle, third: v.third, ing: v.ing, ...e.forms };
      e.locallyVerified = true;
    }
    if (lang === 'en' && e.pos === 'phrasal verb' && EN_PHRASAL.has(lemmaLow)) {
      const ph = EN_PHRASAL.get(lemmaLow);
      e.separability = e.separability || ph.separability;
      e.forms = { base: lemmaLow, past: ph.past, participle: ph.participle, separability: e.separability, ...e.forms };
      e.locallyVerified = true;
    }
    if (lang === 'en' && e.pos === 'adjective' && EN_ADJECTIVES.has(lemmaLow)) {
      const a = EN_ADJECTIVES.get(lemmaLow);
      e.comparative = e.comparative ?? a.comparative; e.superlative = e.superlative ?? a.superlative;
      e.notComparable = e.notComparable ?? a.notComparable;
      e.forms = { comparative: e.comparative, superlative: e.superlative, notComparable: !!e.notComparable, ...e.forms };
      e.locallyVerified = true;
    }
    return e;
  }

  // Beta dictionary: the translation is confirmed by two sources, but it has no conjugation or
  // comparison tables. Those gaps leave the card without forms; they do not make it wrong.
  // A German noun still needs its article, and nothing may contradict the local lexicon.
  const FORM_GAPS = /^(de_noun_missing_plural|de_verb_missing_\w+|de_adj_missing_\w+|en_noun_missing_\w+|en_verb_missing_\w+|en_adj_missing_\w+)$/;

  const TRUSTED_SOURCES = new Set(['wikdict', 'local', 'dictionary', 'curated', 'ai', 'gemini', 'manual', 'separable-gloss', 'practice-dictionary']);

  /**
   * Validate a candidate entry for saving as correct. Fail-closed: any
   * missing/incoherent required field rejects the whole entry.
   * @returns {{ok:boolean, errors:string[], entry:object}}
   */
  function validateEntry(rawEntry, opts) {
    const o = opts || {};
    const errors = [];
    let e = enrichEntry(rawEntry || {});
    const lemma = e.lemma;
    const lemmaLow = low(lemma).replace(/^sich\s+/, '');
    const translation = entryTranslation(e);
    if (!e.lang || !CERT_BY_LANG[e.lang]) errors.push('unsupported_language');
    if (e.certification && CERT_BY_LANG[e.lang] && e.certification !== CERT_BY_LANG[e.lang]) errors.push('certification_mismatch');
    if (!lemma || isJunkText(lemma) || lemma.length > 60) errors.push('invalid_lemma');
    if (isFragment(e.surface || lemma, e.context || '', e.lang)) errors.push('fragment');
    if (!e.pos) errors.push('missing_pos');
    if (FUNCTION_POS.has(e.pos)) {
      const isCollocation = lemma.includes(' ') && e.pos === 'phrase';
      if (!isCollocation) errors.push('function_word_not_lexical');
    }
    if (isFunctionWord(lemma, e.lang) && e.pos !== 'phrase') {
      // EN die (verb) / man (noun) are lexical; DE function words are not.
      const lexicalEn = e.lang === 'en' && (EN_VERBS.has(lemmaLow) || EN_NOUNS.has(lemmaLow));
      if (!lexicalEn) errors.push('function_word');
    }
    if (o.requireTranslation !== false) {
      if (!translation || isJunkText(translation)) errors.push('missing_translation');
      else if (low(translation) === lemmaLow && !e.allowSameTranslation && low(e.source || '') !== 'wikdict') errors.push('translation_equals_lemma');
      else if (translation.length > 200) errors.push('translation_too_long');
    }
    if (e.lemmaUncertain) errors.push('lemma_uncertain');
    const source = low(e.source || '');
    const trusted = e.locallyVerified || TRUSTED_SOURCES.has(source);
    if (!trusted) errors.push('unverified_source');
    if (source === 'dict' || source === 'mymemory') errors.push('unverified_source');
    if (e.confidence != null && Number(e.confidence) < 0.7 && !e.locallyVerified) errors.push('low_confidence');

    const f = e.forms;
    if (e.lang === 'de' && e.pos === 'noun') {
      if (!isCap(lemma)) errors.push('de_noun_not_capitalised');
      if (!['der', 'die', 'das'].includes(low(e.article || f.article))) errors.push('de_noun_missing_article');
      const gender = e.gender || f.gender;
      if (gender && GENDER_OF_ARTICLE[low(e.article || f.article)] !== gender) errors.push('de_noun_gender_article_mismatch');
      const plural = e.pluralForm ?? e.plural ?? f.plural;
      const pluralOnly = e.pluralOnly ?? f.pluralOnly;
      const noPlural = e.noPlural ?? f.noPlural;
      if (!plural && !pluralOnly && !noPlural) errors.push('de_noun_missing_plural');
      if (plural && !isCap(plural)) errors.push('de_plural_not_capitalised');
      if (plural && low(plural) === lemmaLow && !(e.samePlural || pluralOnly)) {
        const known = DE_NOUNS.get(lemmaLow);
        if (!known?.samePlural) errors.push('de_plural_equals_singular_unmarked');
      }
      const known = DE_NOUNS.get(lemmaLow);
      if (known && !DE_AMBIGUOUS_NOUNS[lemmaLow]) {
        if (low(e.article || f.article) !== known.article) errors.push('de_noun_article_contradicts_lexicon');
        if (plural && known.plural && low(plural) !== low(known.plural)) errors.push('de_noun_plural_contradicts_lexicon');
      }
    }
    if (e.lang === 'de' && e.pos === 'verb') {
      if (!/(en|eln|ern|^tun|sein)$/.test(lemmaLow)) errors.push('de_verb_not_infinitive');
      for (const k of ['present3', 'praeteritum3', 'participle', 'aux', 'prefixType']) {
        if (!f[k] && e[k] == null) errors.push(`de_verb_missing_${k}`);
      }
      const aux = f.aux || e.aux;
      if (aux && !['haben', 'sein'].includes(aux)) errors.push('de_verb_bad_aux');
      const prefixType = f.prefixType || e.prefixType;
      const prefix = f.prefix ?? e.prefix ?? '';
      if (prefixType && !['separable', 'inseparable', 'none'].includes(prefixType)) errors.push('de_verb_bad_prefix_type');
      if (prefixType === 'separable' && (!prefix || !lemmaLow.startsWith(prefix))) errors.push('de_separable_prefix_mismatch');
      if (prefixType === 'separable' && f.participle && !low(f.participle).startsWith(`${prefix}ge`) && lemmaLow !== 'kennenlernen' && DE_VERBS.get(lemmaLow)?.participle !== low(f.participle)) errors.push('de_separable_participle_missing_ge');
      if (prefixType === 'inseparable' && f.participle && /^ge/.test(low(f.participle))) errors.push('de_inseparable_participle_ge');
      if (/ieren$/.test(lemmaLow) && f.participle && /^ge/.test(low(f.participle))) errors.push('de_ieren_participle_ge');
      if (typeof (f.reflexive ?? e.reflexive) !== 'boolean') errors.push('de_verb_missing_reflexive_flag');
      const known = DE_VERBS.get(lemmaLow);
      if (known) {
        if (f.participle && low(f.participle) !== known.participle) errors.push('de_verb_participle_contradicts_lexicon');
        if (aux && aux !== known.aux) errors.push('de_verb_aux_contradicts_lexicon');
        if (prefixType && prefixType !== known.prefixType) errors.push('de_verb_prefix_type_contradicts_lexicon');
      }
    }
    if (e.lang === 'de' && e.pos === 'adjective') {
      const notComp = e.notComparable ?? f.notComparable;
      if (!notComp && !(e.comparative || f.comparative)) errors.push('de_adj_missing_comparative');
      if (!notComp && !(e.superlative || f.superlative)) errors.push('de_adj_missing_superlative');
    }
    if (e.lang === 'en' && e.pos === 'noun') {
      const countability = e.countability || f.countability;
      if (!['countable', 'uncountable', 'both'].includes(countability)) errors.push('en_noun_missing_countability');
      const plural = e.pluralForm ?? e.plural ?? f.plural;
      if (countability !== 'uncountable' && !plural) errors.push('en_noun_missing_plural');
      if (countability === 'uncountable' && plural) errors.push('en_uncountable_with_plural');
      const known = EN_NOUNS.get(lemmaLow);
      if (known && plural && known.plural && low(plural) !== low(known.plural)) errors.push('en_noun_plural_contradicts_lexicon');
      if (known && countability && countability !== known.countability) errors.push('en_noun_countability_contradicts_lexicon');
    }
    if (e.lang === 'en' && (e.pos === 'verb' || e.pos === 'phrasal verb')) {
      if (!f.past) errors.push('en_verb_missing_past');
      if (!f.participle) errors.push('en_verb_missing_participle');
      if (e.pos === 'phrasal verb') {
        const sep = e.separability || f.separability;
        if (!['separable', 'inseparable', 'three-part', 'intransitive'].includes(sep)) errors.push('en_phrasal_missing_separability');
        if (!lemma.includes(' ')) errors.push('en_phrasal_not_multiword');
      }
      const known = EN_VERBS.get(lemmaLow);
      if (known && f.past && low(f.past) !== low(known.past)) errors.push('en_verb_past_contradicts_lexicon');
      if (known && f.participle && low(f.participle) !== low(known.participle)) errors.push('en_verb_participle_contradicts_lexicon');
    }
    if (e.lang === 'en' && e.pos === 'adjective') {
      const notComp = e.notComparable ?? f.notComparable;
      if (!notComp && !(e.comparative || f.comparative)) errors.push('en_adj_missing_comparative');
      if (!notComp && !(e.superlative || f.superlative)) errors.push('en_adj_missing_superlative');
    }
    const blocking = source === 'wikdict' ? errors.filter((x) => !FORM_GAPS.test(x)) : errors;
    e = { ...e, translation: translation || e.translation || '', verified: blocking.length === 0 };
    if (errors.length > blocking.length) e.formsIncomplete = true;
    return { ok: blocking.length === 0, errors: [...new Set(blocking)], entry: e };
  }

  /** Identity for dedupe/sync: lang+cert+level+lemma+pos+sense. Legacy cards
   *  without language are quarantined under `legacy|` and never merge with
   *  classified cards. */
  function identityKey(card) {
    const c = card || {};
    const lang = normLang(c.lang || c.sourceLang || c.subject, c.certification);
    const lemma = low(c.lemma || c.word || '').replace(/^sich\s+/, '');
    if (!lang) return `legacy|${lemma}`;
    const cert = normCert(lang, c.certification);
    const level = String(c.level || c.sourceLevel || 'B1').toUpperCase();
    const pos = normPos(c.pos || c.type || '') || 'unknown';
    const sense = low(c.senseKey || c.sense || '') || 'default';
    return `${lang}|${cert}|${level}|${lemma}|${pos}|${sense}`;
  }
  function tombstoneKey(card) { return identityKey(card); }

  /**
   * Safe sync timestamp for a card. `nextReview` is a future SRS date, never
   * a modification time: using it let a reviewed card outrank its own
   * tombstone and resurrect after Clear All. A clock set far in the future
   * (or a poisoned payload) is ignored, so it cannot win forever
   * against later edits, re-adds or deletions.
   */
  const TS_SKEW_MS = 5 * 60 * 1000;
  function safeTimestamp(value, now = Date.now()) {
    const ts = Number(value);
    if (!Number.isFinite(ts) || ts <= 0) return 0;
    // Beyond a small clock skew the value is untrustworthy, not "newest":
    // ignoring it lets a real edit/deletion win and falls back to savedAt.
    return ts > now + TS_SKEW_MS ? 0 : ts;
  }
  function cardTimestamp(card, now = Date.now()) {
    for (const v of [card?.updatedAt, card?.savedAt, card?.createdAt]) {
      const ts = safeTimestamp(v, now);
      if (ts) return ts;
    }
    return 0;
  }
  function isTombstoned(card, tombstones) {
    const key = identityKey(card);
    const legacyKey = `legacy|${low(card?.lemma || card?.word || '')}`;
    const wordLangKey = `${low(card?.lemma || card?.word || '')}|${normLang(card?.lang || card?.sourceLang || '')}`;
    const ts = cardTimestamp(card);
    for (const t of tombstones || []) {
      if (!t?.key) continue;
      if ((t.key === key || t.key === legacyKey || t.key === wordLangKey)
        && safeTimestamp(t.deletedAt) >= ts) return true;
    }
    return false;
  }
  /** Merge card lists by identity; second sense of same lemma coexists. */
  function mergeCards(local, server, tombstones) {
    const map = new Map();
    for (const fc of [...(server || []), ...(local || [])]) {
      if (!fc || !(fc.word || fc.lemma)) continue;
      const key = identityKey(fc);
      const prev = map.get(key);
      const ts = cardTimestamp(fc);
      const prevTs = prev ? cardTimestamp(prev) : 0;
      if (!prev || ts >= prevTs) map.set(key, fc);
    }
    return [...map.values()].filter((fc) => !isTombstoned(fc, tombstones)).slice(0, 500);
  }

  /**
   * Legacy cards saved before validation existed can carry a URL / provider
   * warning as their "translation" (or even as the word). They are hidden
   * from every deck view and count, but the stored data is never rewritten
   * or deleted here: a later repair/sync can still see the original record.
   */
  function isQuarantinedCard(card) {
    if (!card || typeof card !== 'object') return true;
    const word = norm(card.lemma || card.word || '');
    if (!word || isJunkText(word)) return true;
    const glosses = [];
    if (card.translations && typeof card.translations === 'object') {
      glosses.push(...Object.values(card.translations));
    }
    glosses.push(card.translation, card.meaning);
    const present = glosses.map((g) => norm(g)).filter(Boolean);
    if (present.length > 0 && present.every((g) => isJunkText(g))) return true;
    // Known poisoned legacy pairs / fragments: hide, never rewrite stored data.
    const lemma = low(card.lemma || card.word || '');
    const pos = normPos(card.pos || card.type || '');
    if (lemma === 'appen') return true;
    if (lemma === 'auswirkung' && present.some((g) => /^training$/i.test(g))) return true;
    if (lemma === 'altersgruppen' && pos === 'verb') return true;
    if (lemma === 'ausgebildetes' && pos === 'verb') return true;
    return false;
  }

  /**
   * The one deck every count and list must agree on: quarantined legacy
   * cards out, duplicate identities collapsed to the newest copy. Purely a
   * view — the input array and its cards are left untouched.
   */
  function displayableCards(cards) {
    const list = (cards || []).filter((fc) => fc && !isQuarantinedCard(fc));
    const baseOf = (fc) => {
      const parts = identityKey(fc).split('|');
      return parts.length >= 6 ? parts.slice(0, 4).join('|') : identityKey(fc);
    };
    const knownBases = new Set(
      list.filter((fc) => normPos(fc.pos || fc.type || '')).map(baseOf),
    );
    const byKey = new Map();
    for (const fc of list) {
      const pos = normPos(fc.pos || fc.type || '');
      // An old copy without POS is the same card as its classified twin.
      if (!pos && knownBases.has(baseOf(fc))) continue;
      const key = identityKey(fc);
      const prev = byKey.get(key);
      if (!prev || cardTimestamp(fc) >= cardTimestamp(prev)) byKey.set(key, fc);
    }
    // Keep the deck's own order (type grouping/sorting happens upstream).
    const kept = new Set(byKey.values());
    return list.filter((fc) => kept.has(fc));
  }
  function dedupeDecision(candidate, existing) {
    const key = identityKey(candidate);
    const dup = (existing || []).find((c) => !isQuarantinedCard(c) && identityKey(c) === key);
    return { duplicate: !!dup, existing: dup || null, key };
  }

  // ── structured AI lookup ───────────────────────────────────────────────
  function buildAiLookupPrompt({ surface, context, lang, to, level }) {
    const cert = lang === 'de' ? 'Goethe B1 German' : 'Cambridge B1 English';
    return [
      `You are a ${cert} lexicographer. Analyse the clicked surface in context and reply with ONLY one JSON object, no markdown, no explanation.`,
      `Surface: ${JSON.stringify(norm(surface))}`,
      `Sentence: ${JSON.stringify(norm(context).slice(0, 500))}`,
      `Target language for translation: ${JSON.stringify(low(to) || 'es')}`,
      'Schema: {"lemma":string,"pos":"noun|verb|phrasal verb|adjective|adverb|phrase|preposition|conjunction|article|pronoun","senseKey":string,"translation":string,"confidence":number,"article":"der|die|das|null","gender":"m|f|n|null","plural":string|null,"pluralOnly":boolean,"noPlural":boolean,"countability":"countable|uncountable|both|null","forms":{"present3":string,"praeteritum3":string,"participle":string,"aux":"haben|sein","prefix":string,"prefixType":"separable|inseparable|none","reflexive":boolean,"imperativeDu":string,"zuInfinitive":string,"base":string,"past":string,"separability":"separable|inseparable|three-part|intransitive","comparative":string|null,"superlative":string|null,"notComparable":boolean}}',
      'Rules:',
      '- lemma is the dictionary form for THIS sense in THIS sentence (German nouns capitalised singular; German verbs full infinitive incl. separable prefix and "sich" if reflexive; English phrasal verbs complete).',
      '- Never invent a lemma by adding -en/-s to the surface. If unsure, set confidence below 0.7.',
      '- German noun: article+gender+plural are mandatory (plural null only with noPlural=true or pluralOnly=true).',
      '- German verb: present3, praeteritum3, participle, aux, prefix/prefixType, reflexive, imperativeDu, zuInfinitive are mandatory. Inseparable and -ieren participles have no ge-; separable participles are prefix+ge+root and zu-infinitive is prefix+zu+root.',
      '- English noun: plural+countability mandatory (plural null only if uncountable). English verb/phrasal: past+participle mandatory; phrasal separability mandatory.',
      '- Adjective: comparative+superlative mandatory unless notComparable=true.',
      '- Function words (article/preposition/conjunction/pronoun) must use that pos; do not disguise them as verbs/nouns.',
      '- translation: natural equivalent for this sense only, 1-4 words, no article unless needed.',
      `- level: ${JSON.stringify(String(level || 'B1').toUpperCase())}`,
    ].join('\n');
  }

  /** Parse + validate a structured AI response. Returns null entry on any
   *  incoherence — callers must not show/save unvalidated AI fields. */
  function parseAiLookup(raw, expected) {
    const exp = expected || {};
    let obj = raw;
    if (typeof raw === 'string') {
      const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
      try { obj = JSON.parse(text); } catch (_) { return { ok: false, errors: ['ai_not_json'], entry: null }; }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, errors: ['ai_not_object'], entry: null };
    const lang = normLang(exp.lang || exp.subject, exp.certification);
    // Cross-check against local resolution when the surface is known: an AI
    // lemma/POS contradicting verified local tables is rejected outright.
    const local = exp.surface ? resolveSurface(exp.surface, exp.context || '', { lang, certification: exp.certification, level: exp.level, senseKey: obj.senseKey }) : null;
    const candidate = {
      ...obj,
      lang, certification: normCert(lang, exp.certification), level: exp.level || 'B1',
      surface: exp.surface || '', context: exp.context || '',
      source: 'ai', translation: obj.translation || '',
      forms: obj.forms || {},
      article: obj.article || obj.forms?.article, gender: obj.gender || obj.forms?.gender,
      plural: obj.plural ?? obj.forms?.plural, pluralForm: obj.plural ?? obj.forms?.plural,
      pluralOnly: obj.pluralOnly ?? obj.forms?.pluralOnly, noPlural: obj.noPlural ?? obj.forms?.noPlural,
      countability: obj.countability || obj.forms?.countability,
      separability: obj.separability || obj.forms?.separability,
      comparative: obj.comparative ?? obj.forms?.comparative, superlative: obj.superlative ?? obj.forms?.superlative,
      notComparable: obj.notComparable ?? obj.forms?.notComparable,
      reflexive: obj.reflexive ?? obj.forms?.reflexive, prefix: obj.prefix ?? obj.forms?.prefix,
      prefixType: obj.prefixType || obj.forms?.prefixType,
    };
    if (local?.verified && local.pos && normPos(obj.pos) !== local.pos) {
      return { ok: false, errors: ['ai_pos_contradicts_local'], entry: null };
    }
    if (local?.verified && local.lemma && low(obj.lemma).replace(/^sich\s+/, '') !== low(local.lemma).replace(/^sich\s+/, '')) {
      return { ok: false, errors: ['ai_lemma_contradicts_local'], entry: null };
    }
    const v = validateEntry(candidate);
    if (!v.ok) return { ok: false, errors: v.errors, entry: null };
    return { ok: true, errors: [], entry: { ...v.entry, verified: true, source: 'ai' } };
  }

  /** Principal parts for a German verb lemma (local tables only). */
  function deVerbForms(lemma) {
    const v = DE_VERBS.get(low(lemma).replace(/^sich\s+/, ''));
    return v ? { ...v } : null;
  }
  function lookupLemma(lemma, lang, pos) {
    const l = normLang(lang);
    const k = low(lemma).replace(/^sich\s+/, '');
    if (l === 'de') {
      if (pos === 'noun' || (!pos && DE_NOUNS.has(k))) return DE_NOUNS.get(k) || null;
      if (pos === 'verb' || (!pos && DE_VERBS.has(k))) return DE_VERBS.get(k) || null;
      if (pos === 'adjective' || (!pos && DE_ADJECTIVES.has(k))) return DE_ADJECTIVES.get(k) || null;
    }
    if (l === 'en') {
      if (pos === 'noun' || (!pos && EN_NOUNS.has(k))) return EN_NOUNS.get(k) || null;
      if (pos === 'phrasal verb' || (!pos && EN_PHRASAL.has(k))) return EN_PHRASAL.get(k) || null;
      if (pos === 'verb' || (!pos && EN_VERBS.has(k))) return EN_VERBS.get(k) || null;
      if (pos === 'adjective' || (!pos && EN_ADJECTIVES.has(k))) return EN_ADJECTIVES.get(k) || null;
    }
    return null;
  }

  return Object.freeze({
    VERSION, CACHE_VERSION, CERT_BY_LANG,
    resolveSurface, validateEntry, enrichEntry, identityKey, tombstoneKey,
    isTombstoned, mergeCards, dedupeDecision, isFunctionWord, functionPos,
    safeTimestamp, cardTimestamp, isQuarantinedCard, displayableCards,
    isFragment, isJunkText, tokenize, normPos, normLang, normCert,
    buildAiLookupPrompt, parseAiLookup, deVerbForms, lookupLemma,
    entryTranslation,
    DE_NOUNS, DE_VERBS, DE_ADJECTIVES, DE_FUNCTION, DE_SEPARABLE_PREFIXES,
    EN_NOUNS, EN_VERBS, EN_ADJECTIVES, EN_PHRASAL, EN_FUNCTION, EN_FALSE_FRIENDS,
  });
})();

if (typeof window !== 'undefined') window.VocabQuality = VocabQuality;
if (typeof module !== 'undefined') module.exports = VocabQuality;
