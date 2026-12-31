/**
 * Offline tutor — corrections, scores and exercises from fixed rules, no AI and no network.
 *
 * Rules favour precision: a rule only fires on patterns that are wrong in practically every
 * context, so a clean result means "no known error found", never "error-free". Every result
 * carries ruleBased:true and says so to the learner.
 */
const OfflineTutor = (() => {
  const V =
    typeof VocabQuality !== 'undefined'
      ? VocabQuality
      : typeof require === 'function'
        ? require('./vocabQuality.js')
        : null;

  const L = '\\p{L}';
  /** Whole-word, case-insensitive, umlaut-safe (\b is ASCII-only). */
  const rx = (p, flags = 'giu') => new RegExp(`(?<![${L}\\d])(?:${p})(?![${L}\\d])`, flags);
  const START = '(?<=^|[.!?;:]\\s+|\\n\\s*|,\\s+)';
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const likeCase = (from, to) => (/^\p{Lu}/u.test(from) ? cap(to) : to);
  const words = (t) => String(t || '').match(/[\p{L}][\p{L}'’-]*/gu) || [];
  const sentences = (t) => String(t || '').split(/[.!?]+\s|\n+/).map((s) => s.trim()).filter((s) => words(s).length > 1);

  /** rule = [regex, (match, ...groups) => correction|null, type, grammarCategory, explanation] */
  const G = (re, fix, cat, why) => ({ re, fix, type: 'grammar', cat, why });
  const X = (type, re, fix, why) => ({ re, fix, type, cat: null, why });
  const spelling = (map, why) =>
    X('spelling', rx(Object.keys(map).sort((a, b) => b.length - a.length).join('|')), (m) => {
      const to = map[m.toLowerCase()];
      return to ? likeCase(m, to) : null;
    }, why);

  // ── German ────────────────────────────────────────────────────────────
  const SEIN = { ich: 'bin', du: 'bist', er: 'ist', es: 'ist', wir: 'sind', ihr: 'seid' };
  const HABEN = { ich: 'habe', du: 'hast', er: 'hat', es: 'hat', wir: 'haben', ihr: 'habt' };
  const MODAL = {
    können: { ich: 'kann', du: 'kannst', er: 'kann', es: 'kann', wir: 'können', ihr: 'könnt' },
    müssen: { ich: 'muss', du: 'musst', er: 'muss', es: 'muss', wir: 'müssen', ihr: 'müsst' },
    wollen: { ich: 'will', du: 'willst', er: 'will', es: 'will', wir: 'wollen', ihr: 'wollt' },
  };
  const FIN = 'bin|bist|ist|sind|seid|habe|hast|hat|haben|habt|kann|kannst|können|könnt|muss|musst|müssen|müsst|will|willst|wollen|wollt|möchte|möchtest|möchten|soll|sollen|darf|dürfen|war|waren|hatte|hatten|werde|wird|werden';
  const DE_SPELL = {
    daß: 'dass', villeicht: 'vielleicht', vieleicht: 'vielleicht', warscheinlich: 'wahrscheinlich',
    wahrscheinlig: 'wahrscheinlich', nähmlich: 'nämlich', eigendlich: 'eigentlich', entlich: 'endlich',
    hoffendlich: 'hoffentlich', wiklich: 'wirklich', würklich: 'wirklich', garnicht: 'gar nicht',
    garkein: 'gar kein', bischen: 'bisschen', ausserdem: 'außerdem', intressant: 'interessant',
    interesant: 'interessant', interressant: 'interessant', standart: 'Standard', addresse: 'Adresse',
    adrese: 'Adresse', wilkommen: 'willkommen', zurrück: 'zurück', zurùck: 'zurück', nechste: 'nächste',
    nähste: 'nächste', nähsten: 'nächsten', schleißlich: 'schließlich', schliesslich: 'schließlich',
    ziehmlich: 'ziemlich', terminn: 'Termin', familje: 'Familie', profesionell: 'professionell',
    tolerrant: 'tolerant', imer: 'immer', komen: 'kommen', bekomen: 'bekommen', warten_: 'warten',
    freundlischen: 'freundlichen', grüsse: 'Grüße', grüse: 'Grüße', grusse: 'Grüße', gruße: 'Grüße',
    geerte: 'geehrte', geerter: 'geehrter', gehrte: 'geehrte', gehrter: 'geehrter',
    danach_: 'danach', wehrend: 'während', wärend: 'während', obwol: 'obwohl', zuerts: 'zuerst',
  };
  delete DE_SPELL.warten_;
  delete DE_SPELL.danach_;

  // Everyday B1 nouns missing from the shared word list: lemma:gender:plural.
  const DE_MORE = 'Kühlschrank:m:Kühlschränke Schrank:m:Schränke Tisch:m:Tische Stuhl:m:Stühle Park:m:Parks Urlaub:m:Urlaube Ausflug:m:Ausflüge Vorschlag:m:Vorschläge Vorteil:m:Vorteile Nachteil:m:Nachteile Grund:m:Gründe Platz:m:Plätze Balkon:m:Balkone Garten:m:Gärten Flughafen:m:Flughäfen Bahnhof:m:Bahnhöfe Supermarkt:m:Supermärkte Hund:m:Hunde Nachbar:m:Nachbarn Verkehr:m: Lärm:m: Strand:m:Strände Fernseher:m: Vermieter:m: Besitzer:m: Mieter:m: Verkäufer:m: Partner:m: Teilnehmer:m: '
    + 'Umwelt:f: Straße:f:Straßen Prüfung:f:Prüfungen Einladung:f:Einladungen Reise:f:Reisen Lösung:f:Lösungen Meinung:f:Meinungen Küche:f:Küchen Firma:f:Firmen Stelle:f:Stellen Freizeit:f: Natur:f: Gesundheit:f: Erfahrung:f:Erfahrungen Zeitung:f:Zeitungen Werbung:f: Heizung:f:Heizungen Präsentation:f:Präsentationen Nachricht:f:Nachrichten Bibliothek:f:Bibliotheken Party:f:Partys Zukunft:f: Verspätung:f:Verspätungen Miete:f:Mieten '
    + 'Fahrrad:n:Fahrräder Geschenk:n:Geschenke Internet:n: Handy:n:Handys Restaurant:n:Restaurants Hotel:n:Hotels Konzert:n:Konzerte Museum:n:Museen Angebot:n:Angebote Gespräch:n:Gespräche Thema:n:Themen Beispiel:n:Beispiele Dorf:n:Dörfer Wetter:n: Frühstück:n: Gemüse:n: Obst:n: Fleisch:n:';
  let nounIdx = null;
  function deNouns() {
    if (nounIdx) return nounIdx;
    const sing = new Map();
    const any = new Map();
    for (const n of V?.DE_NOUNS?.values?.() || []) {
      const low = n.lemma.toLowerCase();
      // Also adjectives or verbs in running text: "die junge Frau", "was ihr essen wollt".
      if (/\s/.test(n.lemma) || ['junge', 'erwachsene', 'erwachsener', 'essen', 'leben', 'deutsche'].includes(low)) continue;
      any.set(low, n.lemma);
      if (n.plural && !/[\s,/]/.test(n.plural)) any.set(n.plural.toLowerCase(), n.plural);
      // Nouns whose singular equals the plural accept several articles: never judged.
      if (!n.pluralOnly && !n.samePlural && String(n.plural || '').toLowerCase() !== low) sing.set(low, n);
    }
    // -er nouns take -n in the dative plural, so "mit den Lehrer" is wrong in every reading.
    const erNouns = ['lehrer', 'schüler', 'besucher', 'einwohner', 'computer'];
    for (const row of DE_MORE.split(' ')) {
      const [lemma, gender, plural] = row.split(':');
      const low = lemma.toLowerCase();
      if (/er$/.test(low) && gender === 'm' && !plural && low !== 'lärm') { erNouns.push(low); any.set(low, lemma); continue; }
      if (!any.has(low)) any.set(low, lemma);
      if (plural && !any.has(plural.toLowerCase())) any.set(plural.toLowerCase(), plural);
      if (!sing.has(low)) sing.set(low, { lemma, gender, plural });
    }
    // "Eltern, die arbeiten" is a verb, not a noun without its capital.
    for (const low of [...any.keys()]) if (V?.DE_VERBS?.has?.(low)) any.delete(low);
    nounIdx = { sing, any, erNouns };
    return nounIdx;
  }

  function deRules() {
    const { sing, any, erNouns } = deNouns();
    const nounAlt = [...any.keys()].sort((a, b) => b.length - a.length).join('|') || 'zzzz';
    const singAlt = [...sing.keys()].sort((a, b) => b.length - a.length).join('|') || 'zzzz';
    const DET = 'der|die|das|den|dem|des|ein|eine|einen|einem|einer|kein|keine|keinen|keinem|keiner|mein|meine|meinen|meinem|meiner|dein|deine|sein|seine|seinen|ihr|ihre|ihren|unser|unsere|diese|dieser|dieses|diesen|jeden|jede|jedes|im|am|zum|zur|vom|beim|ins';
    const finite = (pron, form) => {
      const p = pron.toLowerCase();
      const f = form.toLowerCase();
      if (p === 'er' && f === 'habe') return null; // reported speech
      const table = [SEIN, HABEN, ...Object.values(MODAL)].find((t) => Object.values(t).includes(f) || (t === SEIN && f === 'sein'));
      return table && table[p] && table[p] !== f ? table[p] : null;
    };
    const DAT = { m: 'em', n: 'em', f: 'er' };
    return [
      spelling(DE_SPELL, 'Rechtschreibung.'),
      X('spelling', new RegExp(`(?<![${L}])(${L}*)(strasse|strassen)(?![${L}])`, 'giu'), (m) => m.replace(/strasse/i, (s) => (s[0] === 'S' ? 'Straße' : 'straße')).replace(/^s/, 'S'), 'Nach langem Vokal schreibt man „ß“: Straße.'),
      G(rx('(denke|denkst|denkt|denken|glaube|glaubst|glaubt|glauben|finde|findest|findet|finden|meine|meint|hoffe|hofft|hoffen|weiß|weißt|wissen|sage|sagt|sagen)(,?) das (ich|du|wir|man|viele|alle|jeder|die|der|es)'), (m, v, comma, next, off, str) => {
        // "Ich finde das viele Essen gut" is a real object: only judged when a verb ends the clause.
        const rest = str.slice(off + m.length).split(/[.,;!?\n]/)[0];
        if (/^(finde|findest|findet|finden|meine)$/i.test(v) && !comma && !new RegExp(`(?:${FIN}|\\p{L}{3,}(?:en|t))\\s*$`, 'iu').test(rest)) return null;
        if (words(rest).length < 2) return null;
        return `${v}, dass ${next}`;
      }, 'konnektor', 'Nach „denken, glauben, finden, wissen“ steht „dass“ (mit ss), nicht „das“.'),
      X('spelling', new RegExp(`(?<=[${L},] )Ich(?![${L}])`, 'gu'), () => 'ich', '„ich“ schreibt man im Satz klein.'),
      X('spelling', new RegExp(`(?<![${L}])(${DET}) (${nounAlt})(?![${L}])`, 'gu'), (m, d, n) => {
        const right = any.get(n);
        return right ? `${d} ${right}` : null;
      }, 'Nomen schreibt man groß.'),
      G(new RegExp(`${START}(ich|du|er|wir) (sein|${FIN})(?![${L}])`, 'giu'), (m, p, f) => {
        const to = finite(p, f);
        return to ? `${p} ${to}` : null;
      }, 'zeitform', 'Das Verb muss zum Subjekt passen.'),
      G(rx('(du|ich) (hat|ist|haben|sind)'), (m, p, f, off, str) => {
        // "das Buch, das du hast" is fine; "du hat" never is. "du und ich haben" is a plural subject.
        if (/(?:und|oder|als|wie)\s+$/i.test(str.slice(0, off))) return null;
        const to = finite(p, f);
        return to ? `${p} ${to}` : null;
      }, 'zeitform', 'Das Verb muss zum Subjekt passen.'),
      G(new RegExp(`${START}(ich|er) ([a-zäöüß]{4,}en)(?![${L}])`, 'giu'), (m, p, inf) => {
        const v = V?.DE_VERBS?.get?.(inf.toLowerCase());
        if (!v || v.prefixType === 'separable' || v.reflexive || inf.toLowerCase() in MODAL) return null;
        if (p.toLowerCase() === 'er') return /^\S+$/.test(v.present3 || '') ? `${p} ${v.present3}` : null;
        return `${p} ${inf.slice(0, -1)}`;
      }, 'zeitform', 'Nach „ich“ endet das Verb meist auf -e, nach „er“ auf -t.'),
      G(rx('(habe|hast|hat|haben|habt)((?: [^\\s.,;!?]+){0,6}) (gegangen|gekommen|geblieben|gewesen|passiert|angekommen|aufgestanden|eingeschlafen|umgezogen|geflogen|gereist|geworden)'), (m, h, mid, part) => {
        const to = { habe: 'bin', hast: 'bist', hat: 'ist', haben: 'sind', habt: 'seid' }[h.toLowerCase()];
        return `${likeCase(h, to)}${mid} ${part}`;
      }, 'zeitform', 'Dieses Verb bildet das Perfekt mit „sein“.'),
      G(new RegExp(`(?<![${L}])(weil|dass|obwohl) (ich|du|er|sie|es|wir|ihr|man) (${FIN}) ([^.,;!?\\n]+)(?=[.,;!?\\n]|$)`, 'giu'), (m, c, p, f, rest) => {
        const w = words(rest);
        if (!w.length || w.length > 9 || /(?:^|\s)(und|oder|aber|weil|dass|wenn)(?:\s|$)/i.test(rest)) return null;
        // "dass ich habe kommen können": already another finite/infinitive cluster at the end.
        if (new RegExp(`(?:^|\\s)(?:${FIN})$`, 'i').test(rest.trim())) return null;
        return `${c} ${p} ${rest.trim()} ${f}`;
      }, 'wortstellung', 'Im Nebensatz steht das konjugierte Verb am Ende.'),
      G(rx(`(mit|bei|von|zu|aus|nach|seit) (ein|mein|dein|sein|ihr|unser|kein) (${singAlt})`), (m, prep, d, n) =>
        `${prep} ${d}${DAT[sing.get(n.toLowerCase())?.gender] || 'em'} ${n}`, 'kasus', 'Nach dieser Präposition steht der Dativ.'),
      G(rx(`(mit|bei|von|zu|aus|nach|seit) (eine|meine|deine|seine|ihre|unsere|keine) (${singAlt})`), (m, prep, d, n) =>
        `${prep} ${d}${sing.get(n.toLowerCase())?.gender === 'f' ? 'r' : 'm'} ${n}`, 'kasus', 'Nach dieser Präposition steht der Dativ.'),
      G(rx(`(mit|bei|von|zu|aus|nach) den (${erNouns.join('|')})`), (m, prep, n) => `${prep} dem ${n}`, 'kasus', 'Nach dieser Präposition steht der Dativ: Singular „dem …er“, Plural „den …ern“.'),
      G(rx('(seit|vor|nach|mit) (zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|\\d{1,3}|einigen|vielen|wenigen) (Monate|Jahre|Tage)'), (m, prep, num, u) => (num === '1' ? null : `${prep} ${num} ${u}n`), 'kasus', 'Bei Zeitangaben mit „seit, vor, nach, mit“ steht der Dativ Plural auf -n.'),
      G(rx(`(ein|kein|mein|dein|sein|unser) (\\p{Ll}{2,}e) (${singAlt})`), (m, d, adj, n, off, str) => {
        const noun = sing.get(n.toLowerCase());
        if (n !== noun.lemma || /^(eine|meine|keine|diese|jede|alle|viele)$/.test(adj)) return null;
        if (noun.gender === 'f') return `${d}e ${adj} ${n}`;
        if (noun.gender === 'n') return `${d} ${adj}s ${n}`;
        const before = str.slice(0, off).split(/[.!?,;\n]/).pop();
        const object = /(?:^|\s)(ich|du|er|wir|man)(?:\s|$)/iu.test(before) && !/(?:^|\s)(bin|bist|ist|sind|war|waren|wird|werde|werden|bleibt)(?:\s|$)/iu.test(before);
        return object ? `${d}en ${adj}n ${n}` : `${d} ${adj}r ${n}`;
      }, 'adjektivdeklination', 'Die Endung des Adjektivs muss zu Genus und Kasus passen.'),
      G(rx(`(mit|bei|von|zu|aus|nach|seit) (der|die|das|den) (${singAlt})`), (m, prep, d, n, off, str) => {
        // "Ihrer Meinung nach die Bürger…", "seit das Handy im Schrank bleibt": not prepositions here.
        if (/^seit$/i.test(prep) || (/^nach$/i.test(prep) && /(?:Meinung|Ansicht)\s+$/.test(str.slice(0, off)))) return null;
        const right = sing.get(n.toLowerCase())?.gender === 'f' ? 'der' : 'dem';
        return right === d.toLowerCase() ? null : `${prep} ${right} ${n}`;
      }, 'kasus', 'Nach dieser Präposition steht der Dativ.'),
      G(rx(`(für|ohne|durch|gegen) (der|dem) (${singAlt})`), (m, prep, d, n) => {
        const right = { m: 'den', f: 'die', n: 'das' }[sing.get(n.toLowerCase())?.gender];
        return right ? `${prep} ${right} ${n}` : null;
      }, 'kasus', 'Nach dieser Präposition steht der Akkusativ.'),
      // Only article + noun pairs that are impossible in every case.
      G(rx(`(der|die|das) (${singAlt})(?!-)`), (m, d, n, off, str) => {
        if (/[,(]\s*$/.test(str.slice(0, off))) return null; // relative pronoun: "…, das Freude macht"
        const g = sing.get(n.toLowerCase())?.gender;
        const low = d.toLowerCase();
        if (g === 'n' && low !== 'das') return `${likeCase(d, 'das')} ${n}`;
        if (g === 'm' && low !== 'der') return `${likeCase(d, 'der')} ${n}`;
        if (g === 'f' && low === 'das') return `${likeCase(d, 'die')} ${n}`;
        return null;
      }, 'artikel', 'Das Nomen hat ein anderes Genus.'),
      G(rx(`(ein|eine) (${singAlt})(?!-)`), (m, d, n) => {
        const right = sing.get(n.toLowerCase())?.gender === 'f' ? 'eine' : 'ein';
        return right === d.toLowerCase() ? null : `${likeCase(d, right)} ${n}`;
      }, 'artikel', 'Der Artikel passt nicht zum Genus des Nomens.'),
      G(rx('in (Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag|Wochenende)'), (m, d) => `am ${d}`, 'praeposition', 'Bei Tagen sagt man „am“.'),
      G(rx('(in) ((?:19|20)\\d\\d)'), (m, i, y) => `${likeCase(i, 'im')} Jahr ${y}`, 'praeposition', 'Vor Jahreszahlen steht kein „in“: „2024“ oder „im Jahr 2024“.'),
      G(rx('(gehe|gehst|geht|gehen|fahre|fährst|fährt|fahren) zu Hause'), (m, v) => `${v} nach Hause`, 'praeposition', 'Richtung: „nach Hause“; Ort: „zu Hause“.'),
      G(rx('(ich) (freue|interessiere) (auf|für|über)'), (m, p, v, prep) => `${p} ${v} mich ${prep}`, 'other', 'Das Verb ist reflexiv.'),
      G(rx('(bin|ist) (\\d{1,2}) Jahre(?! alt)'), (m, v, n) => `${v} ${n} Jahre alt`, 'other', 'Beim Alter: „… Jahre alt“.'),
      G(rx('mehr (gut|groß|klein|schnell|schön|billig|teuer|alt|jung)'), (m, a) =>
        ({ gut: 'besser', groß: 'größer', klein: 'kleiner', schnell: 'schneller', schön: 'schöner', billig: 'billiger', teuer: 'teurer', alt: 'älter', jung: 'jünger' })[a.toLowerCase()], 'other', 'Der Komparativ wird mit -er gebildet, nicht mit „mehr“.'),
      G(rx('seid (\\d+|einem|einer|zwei|drei|vier|fünf|letztem|gestern)'), (m, r) => `${likeCase(m, 'seit')} ${r}`, 'praeposition', '„seit“ (Zeit) – „seid“ (ihr seid).'),
      X('cohesion', new RegExp(`([${L}\\d]+) (weil|dass|obwohl)(?![${L}])`, 'giu'), (m, a, c) =>
        /^(und|oder|aber|nur|sondern|auch|vor|allem|gerade|so|ohne|als|anstatt|statt|außer|nicht|vielleicht|eben|dadurch|besonders|einfach|denn|kaum|selbst|bis)$/i.test(a) || c !== c.toLowerCase() ? null : `${a}, ${c}`, 'Vor dem Nebensatz steht ein Komma.'),
    ];
  }

  // ── English ───────────────────────────────────────────────────────────
  const EN_SPELL = {
    recieve: 'receive', recieved: 'received', beautifull: 'beautiful', beatiful: 'beautiful', becouse: 'because',
    becuase: 'because', beacuse: 'because', wich: 'which', freind: 'friend', freinds: 'friends', definately: 'definitely',
    tommorow: 'tomorrow', tomorow: 'tomorrow', tommorrow: 'tomorrow', untill: 'until', adress: 'address', realy: 'really',
    diferent: 'different', diffrent: 'different', confortable: 'comfortable', embarrased: 'embarrassed',
    accomodation: 'accommodation', acommodation: 'accommodation', goverment: 'government', neccessary: 'necessary',
    necesary: 'necessary', seperate: 'separate', begining: 'beginning', writting: 'writing', comming: 'coming',
    studing: 'studying', belive: 'believe', beleive: 'believe', intresting: 'interesting', interessting: 'interesting',
    finaly: 'finally', usualy: 'usually', oportunity: 'opportunity', posible: 'possible', familly: 'family',
    restaurante: 'restaurant', exemple: 'example', enviroment: 'environment', wether_: 'whether', thier: 'their',
    alot: 'a lot', wensday: 'Wednesday', dont: "don't", doesnt: "doesn't", didnt: "didn't", cant: "can't", wont_: "won't",
    isnt: "isn't", arent: "aren't", wasnt: "wasn't", couldnt: "couldn't", wouldnt: "wouldn't", shouldnt: "shouldn't",
    havent: "haven't", hasnt: "hasn't", youre: "you're", theyre: "they're", thats: "that's",
  };
  delete EN_SPELL.wether_;
  delete EN_SPELL.wont_;
  const EN_CAPS = 'monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|april|june|july|august|september|october|november|december|english|spanish|german|french|italian|christmas|london|europe';

  function enRules() {
    const verbs = V?.EN_VERBS;
    const past = new Map();
    for (const v of verbs?.values?.() || []) {
      if (v.past && v.past !== v.base && !/[/\s]/.test(v.past)) past.set(v.past, v.base);
    }
    const pastAlt = [...past.keys()].join('|') || 'zzzz';
    const baseAlt = [...(verbs?.keys?.() || [])].filter((b) => /^[a-z]{2,}$/.test(b) && !['be', 'put', 'cut', 'let', 'set', 'read', 'cost', 'hit', 'hurt', 'shut'].includes(b)).join('|') || 'zzzz';
    return [
      spelling(EN_SPELL, 'Spelling.'),
      X('spelling', /(?<![\p{L}\d.'’])i(?=[\s'’](?!\.))/gu, () => 'I', 'The pronoun "I" is always a capital letter.'),
      X('spelling', new RegExp(`(?<![${L}])(?:${EN_CAPS})(?![${L}])`, 'gu'), (m) => cap(m), 'Days, months, languages and place names take a capital letter.'),
      G(new RegExp(`${START}(he|she|it) (${baseAlt})(?![${L}'’])`, 'giu'), (m, p, b) => {
        const third = verbs.get(b.toLowerCase())?.third;
        return third && third !== b.toLowerCase() ? `${p} ${third}` : null;
      }, 'zeitform', 'After he/she/it the present simple verb takes -s.'),
      G(rx('(he|she|it) (have|do|are|were|don\'t|don’t)'), (m, p, v, off, str) => {
        // "did he have", "should she do", "if she were", "make it do": all correct.
        if (new RegExp(`(?:^|[^${L}])(?:did|does|do|can|could|will|would|should|must|may|might|to|let|make|makes|made|if|wish|though|than|see|help|and|or)\\s+$`, 'iu').test(str.slice(0, off))) return null;
        const to = { have: 'has', do: 'does', are: 'is', were: 'was', "don't": "doesn't", 'don’t': "doesn't" }[v.toLowerCase()];
        return `${p} ${to}`;
      }, 'zeitform', 'The verb must agree with he/she/it.'),
      G(rx('(I|we|they|you) (has|is|was|doesn\'t|doesn’t)'), (m, p, v, off, str) => {
        const low = p.toLowerCase();
        const verb = v.toLowerCase();
        if (low === 'i' && verb === 'was') return null;
        // "the place where they is…" is wrong, but "one of you is" and "between you and I is" are not ours to judge.
        if (/(?:of|and|or|than|to|with|for)\s+$/i.test(str.slice(0, off))) return null;
        const to = { has: 'have', is: low === 'i' ? 'am' : 'are', was: 'were', "doesn't": "don't", 'doesn’t': "don't" }[verb];
        return `${p} ${to}`;
      }, 'zeitform', 'The verb must agree with the subject.'),
      G(rx(`(didn['’]t|did not) (${pastAlt})`), (m, d, p) => `${d} ${past.get(p.toLowerCase())}`, 'zeitform', 'After "did not" use the base form.'),
      G(rx('(can|could|must|should|will|would|might) to'), (m, v, off, str) => (/(?:the|a|this|own|good|free|strong)\s+$/i.test(str.slice(0, off)) ? null : v), 'other', 'Modal verbs are followed by the infinitive without "to".'),
      G(rx('(could|should|would|must|might) of'), (m, v) => `${v} have`, 'other', 'It sounds like "of", but it is "have".'),
      G(rx('more (better|worse|bigger|smaller|easier|cheaper|faster|older|younger|happier|nicer)'), (m, a) => a, 'other', 'Do not combine "more" with an -er comparative.'),
      G(rx('(I) am (agree|disagree)'), (m, i, v) => `${i} ${v}`, 'other', '"Agree" is a verb: "I agree".'),
      G(rx('(I) have (\\d{1,2}) years(?: old)?(?! of)'), (m, i, n) => `${i} am ${n} years old`, 'other', 'Use "be" for age.'),
      G(rx('(informations|advices|furnitures|homeworks|luggages|equipments|knowledges)'), (m) => m.slice(0, -1), 'other', 'This noun is uncountable: no plural.'),
      G(rx('people (is|was|has)'), (m, v, off, str) => /(?:of|with|for|between|many|helping|meeting|about|to)\s+(?:\p{L}+\s+)?$/iu.test(str.slice(0, off)) ? null : `people ${{ is: 'are', was: 'were', has: 'have' }[v.toLowerCase()]}`, 'other', '"People" is plural.'),
      G(rx('since (two|three|four|five|six|seven|eight|nine|ten|\\d{1,2}|many|a few) (years|months|weeks|days|hours)(?! ago)'), (m, n, u) => `for ${n} ${u}`, 'praeposition', 'Use "for" with a period, "since" with a starting point.'),
      G(rx('(depend|depends) (of|from|in)'), (m, v) => `${v} on`, 'praeposition', '"Depend" takes "on".'),
      G(rx('married with'), () => 'married to', 'praeposition', 'You are married "to" someone.'),
      G(rx('interested (on|for|about)'), () => 'interested in', 'praeposition', '"Interested" takes "in".'),
      G(rx('(listen|listens|listened|listening) (music|the radio|podcasts|songs)'), (m, v, o) => `${v} to ${o}`, 'praeposition', '"Listen" takes "to".'),
      G(rx('(explain|explained) (me|him|us|them)'), (m, v, o) => `${v} to ${o}`, 'praeposition', 'You explain something "to" someone.'),
      G(rx('(arrive|arrived|arrives) to'), (m, v) => `${v} at`, 'praeposition', 'Arrive "at" a place or "in" a city.'),
      G(rx(`in (${['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].join('|')})`), (m, d) => `on ${cap(d)}`, 'praeposition', 'Use "on" with days.'),
      G(rx(`(look|looking) forward to (${baseAlt})(?= (?:you|it|from|there|the|my|your|to))`), (m, l, b) => {
        const ing = verbs.get(b.toLowerCase())?.ing;
        return ing ? `${l} forward to ${ing}` : null;
      }, 'other', '"Look forward to" is followed by -ing.'),
      G(rx(`(enjoy|enjoyed|enjoys|finish|finished|avoid) to (${baseAlt})`), (m, v, b) => {
        const ing = verbs.get(b.toLowerCase())?.ing;
        return ing ? `${v} ${ing}` : null;
      }, 'other', 'This verb is followed by -ing.'),
      G(/(?<![\p{L}\d])(a) ((?:apple|orange|egg|idea|email|animal|old|interesting|important|example|evening|exam|english|easy|open|umbrella|hour|office|island|airport|actor|artist|uncle|aunt)\p{L}*)/giu, (m, a, n) => `${a}n ${n}`, 'artikel', 'Use "an" before a vowel sound.'),
      G(rx('(an) (university|european|uniform|useful|one|house|car|book|friend|teacher|problem|job)'), (m, a, n) => `${a.slice(0, 1)} ${n}`, 'artikel', 'Use "a" before a consonant sound.'),
    ];
  }

  let ruleCache = {};
  const rulesFor = (lang) => (ruleCache[lang] ||= lang === 'en' ? enRules() : deRules());

  function correctText(text, { lang = 'de' } = {}) {
    let out = String(text || '');
    const errors = [];
    for (const r of rulesFor(lang)) {
      out = out.replace(r.re, (m, ...groups) => {
        const to = r.fix(m, ...groups);
        if (to == null || to === m) return m;
        errors.push({
          original: m.trim(), correction: to.trim(), type: r.type,
          ...(r.cat ? { grammarCategory: r.cat } : {}), explanation: r.why,
        });
        return to;
      });
    }
    out = out.replace(/(^|(?<=\p{L}{2})[.!?]\s+)(\p{Ll})/gu, (m, a, b, off) => {
      // German mails go on in lower case after "Liebe Anna," – only real sentence starts here.
      const word = out.slice(off + a.length).match(/^\p{L}+/u)?.[0] || b;
      if (/\d[.]\s+$/.test(out.slice(Math.max(0, off - 2), off + a.length)) || /(?:z\.|B\.|bzw\.|ca\.|usw\.|etc\.|e\.g\.|i\.e\.|Mr\.|Dr\.|Nr\.)\s*$/.test(out.slice(Math.max(0, off - 5), off + a.length))) return m;
      errors.push({ original: word, correction: cap(word), type: 'spelling', explanation: lang === 'en' ? 'A sentence starts with a capital letter.' : 'Der Satzanfang wird großgeschrieben.' });
      return a + b.toUpperCase();
    });
    return { correctedText: out, errors };
  }

  // ── Scoring ───────────────────────────────────────────────────────────
  const CONNECT = {
    de: ['weil', 'denn', 'deshalb', 'deswegen', 'trotzdem', 'obwohl', 'aber', 'außerdem', 'zuerst', 'dann', 'danach', 'schließlich', 'wenn', 'dass', 'damit', 'zum beispiel', 'einerseits', 'andererseits', 'jedoch', 'also', 'als', 'bevor', 'nachdem', 'während', 'sondern'],
    en: ['because', 'so', 'but', 'however', 'although', 'also', 'first', 'then', 'after', 'finally', 'when', 'if', 'while', 'for example', 'in addition', 'on the other hand', 'therefore', 'before', 'which', 'who', 'that', 'instead'],
  };
  const STOP = {
    de: 'der die das und ich du sie er es wir ihr ist sind nicht ein eine mit für auf in zu im am von den dem auch habe hat haben bin war aber wenn weil dass mir mich dir dich uns so sehr'.split(' '),
    en: 'the and i you he she it we they is are not a an with for on in to of my your have has was were but if because that me him her us so very at this'.split(' '),
  };
  // Any real text is full of these: in 4,376 exam texts 99% have at least 26% of them. A word list has about 5%.
  const FUNCTION_WORDS = {
    de: new Set([...STOP.de, ...'einen einem einer kein keine zum zur an vom bei nach des waren hatte hatten oder man kann können möchte muss will würde werden wird als wie noch schon mein meine meinen meiner dein deine ihre ihnen sich da um aus dann'.split(' ')]),
    en: new Set([...STOP.en, ...'am no at to from by their had be been do did does or there them can could will would should as about when what which who like go went'.split(' ')]),
  };
  const PROMPT_WORDS = new Set('schreiben sprechen vergessen anrede gruß wörter sagen erklären beschreiben begründen meinung thema halten kurze präsentation stellen fragen gemeinsam planen partner partnerin aufgabe punkte write email target words notes mention explain describe discuss about what choose following tasks article story sentence answer partner task'.split(' '));

  const contentWords = (t, lang) =>
    [...new Set(words(t).map((w) => w.toLowerCase()).filter((w) => w.length > 3 && !STOP[lang].includes(w) && !PROMPT_WORDS.has(w)))];
  const share = (n, d) => (d ? Math.max(0, Math.min(1, n / d)) : 0);

  function analyse(text, task, lang) {
    const low = words(text).map((w) => w.toLowerCase());
    const { correctedText, errors } = correctText(text, { lang });
    const joined = ` ${low.join(' ')} `;
    const other = lang === 'de' ? 'en' : 'de';
    const own = low.filter((w) => STOP[lang].includes(w)).length;
    const foreign = low.filter((w) => STOP[other].includes(w) && !STOP[lang].includes(w)).length;
    const ending = text.trim().replace(/[\s.!?…]+$/, ''); // "Kind regards." closes the letter too
    const taskWords = contentWords(task, lang);
    const stems = new Set(low.map((w) => w.slice(0, 5)));
    const taskLow = ` ${words(task).map((w) => w.toLowerCase()).join(' ')} `;
    let copied = 0;
    for (let i = 0; i + 5 <= low.length; i++) if (taskLow.includes(` ${low.slice(i, i + 5).join(' ')} `)) copied++;
    return {
      count: low.length,
      sentences: sentences(text).length,
      connectors: CONNECT[lang].filter((c) => joined.includes(` ${c} `)),
      variety: low.length ? new Set(low).size / Math.sqrt(2 * low.length) : 0,
      longWords: share(low.filter((w) => w.length >= 8).length, low.length),
      onTopic: taskWords.length ? share(taskWords.filter((w) => stems.has(w.slice(0, 5))).length, Math.min(4, taskWords.length)) : 1,
      wrongLanguage: low.length >= 8 && foreign > own,
      notSentences: low.length >= 25 && low.filter((w) => FUNCTION_WORDS[lang].has(w)).length / low.length < 0.18,
      copied: share(copied, Math.max(1, low.length - 4)),
      greeting: lang === 'de' ? /^\s*(liebe|lieber|hallo|sehr geehrte[rsn]?|guten (tag|morgen|abend)|hi)(?!\p{L})/iu.test(text) : /^\s*(dear|hi|hello|hey)(?!\p{L})/iu.test(text),
      closing: lang === 'de' ? /(gr(ü|ue)(ß|ss)en?|gru(ß|ss)|hochachtungsvoll|mfg|lg|tschüss|bis (bald|dann|morgen|später)|dein|deine|ihr|ihre)(?!\p{L})[^.!?]{0,60}$/iu.test(ending) : /(best wishes|regards|love|see you|bye|yours|take care|write (back )?soon|cheers|sincerely|faithfully)(?!\p{L})[^.?]{0,60}$/iu.test(ending),
      correctedText,
      errors,
    };
  }

  // Tasks say "circa 80 Wörter": 90% of the target counts as long enough, as in writingLengthHint.
  const longEnough = (count, target) => count >= Math.round(target * 0.9);

  /** Four 0–1 scores. Capped at 0.9: fixed rules cannot certify a perfect text. */
  function rate(a, minWords, isLetter, lang) {
    const len = minWords ? (longEnough(a.count, minWords) ? 1 : share(a.count, minWords)) : share(a.count, 40);
    let task = 0.55 * len + 0.3 * a.onTopic + 0.15 * (isLetter ? (Number(a.greeting) + Number(a.closing)) / 2 : 1);
    let coherence = 0.35 + 0.4 * share(a.connectors.length, 4) + 0.25 * share(a.sentences, 5);
    let vocab = 0.3 + 0.45 * share(a.variety - 2, 3) + 0.25 * share(a.longWords, 0.16);
    const per100 = a.count ? (a.errors.length * 100) / Math.max(a.count, 25) : 0;
    let grammar = 0.88 - 0.06 * per100;
    const cut = a.wrongLanguage ? 0.1 : a.notSentences ? 0.3 : len < 0.5 ? 0.35 + len : 1;
    const plagiarised = a.copied > 0.5 ? 0.3 : 1;
    // A short answer has not finished the task, whatever else it does well.
    if (minWords && !longEnough(a.count, minWords)) task = Math.min(task, 0.45 + 0.35 * len);
    [task, coherence, vocab, grammar] = [task, coherence, vocab, grammar].map((x) => Math.max(0, Math.min(0.9, x)) * cut * plagiarised);
    return { task, coherence, vocab, grammar };
  }

  const NOTE = {
    de: 'Automatische Prüfung ohne KI: Sie erkennt häufige Fehler, aber nicht alle. Die Punktzahl ist nur ein Richtwert.',
    en: 'Automatic check without AI: it finds common mistakes, not all of them. The score is only a guide.',
  };

  function comments(a, minWords, isLetter, lang) {
    const de = lang === 'de';
    const good = [];
    const todo = [];
    const linking = a.connectors.slice(0, 4).join(', ').replace('zum beispiel', 'zum Beispiel');
    if (a.wrongLanguage) todo.push(de ? 'Der Text scheint nicht auf Deutsch zu sein.' : 'The text does not seem to be in English.');
    if (a.notSentences) todo.push(de ? 'Das sind einzelne Wörter, keine Sätze. Schreiben Sie ganze Sätze.' : 'These are separate words, not sentences. Write full sentences.');
    if (a.copied > 0.5) todo.push(de ? 'Große Teile sind aus der Aufgabe kopiert. Schreiben Sie eigene Sätze.' : 'Large parts are copied from the task. Use your own sentences.');
    if (minWords) {
      if (longEnough(a.count, minWords)) good.push(de ? `Länge erreicht (${a.count} Wörter).` : `Length reached (${a.count} words).`);
      else todo.push(de ? `Zu kurz: ${a.count} von ca. ${minWords} Wörtern.` : `Too short: ${a.count} of about ${minWords} words.`);
    }
    if (isLetter && !a.greeting) todo.push(de ? 'Die Anrede fehlt (z. B. „Liebe Anna,“).' : 'The greeting is missing (e.g. "Dear Sam,").');
    if (isLetter && !a.closing) todo.push(de ? 'Der Gruß am Ende fehlt (z. B. „Viele Grüße“).' : 'The closing is missing (e.g. "Best wishes").');
    if (a.connectors.length >= 3) good.push(de ? `Gute Verbindungen: ${linking}.` : `Good linking words: ${linking}.`);
    else todo.push(de ? 'Verbinden Sie Ihre Sätze mehr (weil, deshalb, außerdem, trotzdem).' : 'Link your sentences more (because, however, also, so).');
    if (a.onTopic < 0.5) todo.push(de ? 'Gehen Sie genauer auf die Punkte der Aufgabe ein.' : 'Cover the points in the task more clearly.');
    if (a.count >= 25 && !a.wrongLanguage && !a.errors.length) good.push(de ? 'Keine der bekannten häufigen Fehler gefunden.' : 'None of the common mistakes we check for were found.');
    return { good, todo };
  }

  function errorCounts(errors) {
    const out = {};
    errors.forEach((e) => { out[e.type] = (out[e.type] || 0) + 1; });
    return out;
  }
  const grammarSummary = (errors) => {
    const c = {};
    errors.filter((e) => e.grammarCategory).forEach((e) => { c[e.grammarCategory] = (c[e.grammarCategory] || 0) + 1; });
    return Object.entries(c).map(([category, count]) => ({ category, count, severity: count >= 2 ? 'major' : 'minor' }));
  };
  const langOf = (l) => (String(l || 'de').slice(0, 2) === 'en' ? 'en' : 'de');

  const TAG_EN = { zeitform: 'verb forms', wortstellung: 'word order', kasus: 'prepositions and pronouns', artikel: 'articles' };

  function evaluateWriting(t, { lang, passPercent = 60 } = {}) {
    const lg = langOf(lang);
    const text = String(t.userText || '').trim();
    const task = String(t.task || '');
    const minWords = Number(t.minWords) || 0;
    const isLetter = /(e-?mail|brief|nachricht|anrede|letter|\bemail\b)/i.test(task) && !/(forum|article|story|artikel)/i.test(task);
    const a = analyse(text, task, lg);
    const r = rate(a, minWords, isLetter, lg);
    const max = lg === 'de' && Number(t.teil) === 3
      ? { erfuellung: 20, kohaerenz: 20, wortschatz: 30, strukturen: 30 }
      : { erfuellung: 25, kohaerenz: 25, wortschatz: 25, strukturen: 25 };
    const rubric = {
      erfuellung: Math.floor(r.task * max.erfuellung), kohaerenz: Math.floor(r.coherence * max.kohaerenz),
      wortschatz: Math.floor(r.vocab * max.wortschatz), strukturen: Math.floor(r.grammar * max.strukturen),
    };
    const totalScore = Object.values(rubric).reduce((x, y) => x + y, 0);
    const { good, todo } = comments(a, minWords, isLetter, lg);
    const points = grammarSummary(a.errors).slice(0, 3).map((s) => {
      const e = a.errors.find((x) => x.grammarCategory === s.category);
      return { tag: (lg === 'en' && TAG_EN[s.category]) || s.category.replace(/_/g, ' '), explanation: e.explanation, example: e.correction };
    });
    return {
      id: String(t.id ?? ''), score: totalScore, totalScore, passed: totalScore >= passPercent,
      evaluated: true, ai: true, ruleBased: true, feedbackLevel: 'full', rubric, rubricMax: max,
      summary: [...good, ...todo, NOTE[lg]].join(' '),
      errorCounts: errorCounts(a.errors), correctedText: a.correctedText, errors: a.errors.slice(0, 8),
      grammarPoints: points, grammarErrorSummary: grammarSummary(a.errors),
      partMeta: { aufgabe: t.aufgabe, teil: t.teil },
    };
  }

  function evaluateSpeaking(t, { lang, passPercent = 60 } = {}) {
    const lg = langOf(lang);
    const de = lg === 'de';
    // Speech recognition gives no punctuation or capitals: those are not the learner's mistakes.
    // Only the learner's words count: drop typed examiner/partner lines and the "Me:" labels.
    const text = String(t.transcript || '').split('\n')
      .filter((l) => !/^\s*(examiner|partner(in)?|prüfer(in)?|examinador(a)?)\s*:/i.test(l))
      .map((l) => l.replace(/^\s*(me|ich|yo)\s*:\s*/i, '')).join('\n').trim();
    const a = analyse(text, [t.situation, t.photoAlt, ...(t.points || [])].join(' '), lg);
    a.errors = a.errors.filter((e) => e.type !== 'spelling' && e.type !== 'cohesion');
    a.sentences = Math.max(a.sentences, Math.floor(a.count / 12));
    const minWords = Number(t.teil) === 2 ? 80 : 40;
    const r = rate(a, minWords, false, lg);
    const s5 = (x) => Math.min(Math.round(x * 5), longEnough(a.count, minWords) ? 5 : 4);
    const criteria = [
      [de ? 'Aufgabenerfüllung' : 'Task achievement', r.task], [de ? 'Wortschatz' : 'Vocabulary', r.vocab],
      [de ? 'Grammatik' : 'Grammar', r.grammar], [de ? 'Kohärenz' : 'Coherence', r.coherence],
    ].map(([name, x]) => ({ name, score: s5(x), comment: '' }));
    const totalScore = criteria.reduce((n, c) => n + c.score * 5, 0);
    const { good, todo } = comments(a, minWords, false, lg);
    return {
      id: String(t.id ?? ''), score: totalScore, totalScore, passed: totalScore >= passPercent,
      evaluated: true, ai: true, ruleBased: true, feedbackLevel: 'full', criteria,
      overallFeedback: NOTE[lg], strongPoints: good, improvements: todo,
      errors: a.errors.slice(0, 8), grammarErrorSummary: grammarSummary(a.errors), errorCounts: errorCounts(a.errors),
      correctedVersion: a.errors.length ? a.correctedText : '', transcript: text,
      ausspracheNote: de ? 'Aussprache nicht bewertbar (nur Text).' : 'Pronunciation cannot be scored from text.',
    };
  }

  // ── Grammar topics and drills ─────────────────────────────────────────
  const DRILLS = {
    de: {
      wortstellung: ['Wortstellung im Nebensatz', 'Nach weil, dass, obwohl und wenn steht das konjugierte Verb am Ende.', [['Ich lerne Deutsch, weil ich will in Berlin arbeiten.', 'Ich lerne Deutsch, weil ich in Berlin arbeiten will.'], ['Er sagt, dass er hat keine Zeit.', 'Er sagt, dass er keine Zeit hat.'], ['Morgen ich gehe ins Kino.', 'Morgen gehe ich ins Kino.'], ['Wir bleiben zu Hause, wenn es ist kalt.', 'Wir bleiben zu Hause, wenn es kalt ist.']]],
      kasus: ['Akkusativ und Dativ', 'mit, bei, von, zu, aus, nach, seit + Dativ; für, ohne, durch, gegen, um + Akkusativ.', [['Ich fahre mit der Bus.', 'Ich fahre mit dem Bus.'], ['Das Geschenk ist für der Lehrer.', 'Das Geschenk ist für den Lehrer.'], ['Sie wohnt bei ihre Eltern.', 'Sie wohnt bei ihren Eltern.'], ['Ich sehe der Mann.', 'Ich sehe den Mann.']]],
      artikel: ['Artikel und Genus', 'Lernen Sie jedes Nomen mit Artikel. Wörter auf -ung, -heit, -keit sind feminin, auf -chen neutral.', [['Der Wohnung ist groß.', 'Die Wohnung ist groß.'], ['Die Mädchen ist nett.', 'Das Mädchen ist nett.'], ['Das Zeitung liegt hier.', 'Die Zeitung liegt hier.'], ['Ich habe ein Frage.', 'Ich habe eine Frage.']]],
      zeitform: ['Perfekt mit haben oder sein', 'Verben der Bewegung und Veränderung bilden das Perfekt mit sein.', [['Ich habe nach Hause gegangen.', 'Ich bin nach Hause gegangen.'], ['Wir haben zu Hause geblieben.', 'Wir sind zu Hause geblieben.'], ['Er ist einen Kaffee getrunken.', 'Er hat einen Kaffee getrunken.'], ['Du hat angerufen.', 'Du hast angerufen.']]],
      praeposition: ['Präpositionen', 'am Montag, im Januar, um acht Uhr; nach Hause (Richtung), zu Hause (Ort).', [['In Montag habe ich frei.', 'Am Montag habe ich frei.'], ['Ich gehe zu Hause.', 'Ich gehe nach Hause.'], ['Der Kurs beginnt am acht Uhr.', 'Der Kurs beginnt um acht Uhr.'], ['Ich warte für den Bus.', 'Ich warte auf den Bus.']]],
      konnektor: ['Sätze verbinden', 'denn + Hauptsatz, weil + Nebensatz; nach deshalb und trotzdem kommt direkt das Verb.', [['Es regnet, deshalb ich bleibe hier.', 'Es regnet, deshalb bleibe ich hier.'], ['Ich bin müde, trotzdem ich arbeite.', 'Ich bin müde, trotzdem arbeite ich.'], ['Ich komme nicht, denn ich krank bin.', 'Ich komme nicht, denn ich bin krank.']]],
      konjunktiv_ii: ['Konjunktiv II', 'Wünsche und höfliche Bitten: würde + Infinitiv, hätte, wäre, könnte.', [['Wenn ich Zeit habe, würde ich reisen.', 'Wenn ich Zeit hätte, würde ich reisen.'], ['Ich wäre gern ein Haus.', 'Ich hätte gern ein Haus.'], ['Kannten Sie mir bitte helfen?', 'Könnten Sie mir bitte helfen?']]],
      passiv: ['Passiv', 'werden + Partizip II am Satzende.', [['Das Haus wird bauen.', 'Das Haus wird gebaut.'], ['Die Briefe wird geschrieben.', 'Die Briefe werden geschrieben.'], ['Das Auto ist gestern repariert worden wurde.', 'Das Auto ist gestern repariert worden.']]],
      adjektivdeklination: ['Adjektivendungen', 'Nach der, die, das im Nominativ: -e; im Dativ immer -en.', [['Das ist ein gute Film.', 'Das ist ein guter Film.'], ['Der neuer Lehrer ist nett.', 'Der neue Lehrer ist nett.'], ['Mit dem altem Auto fahre ich nicht.', 'Mit dem alten Auto fahre ich nicht.']]],
      relativsatz: ['Relativsätze', 'Das Pronomen richtet sich nach dem Nomen; das Verb steht am Ende.', [['Der Mann, die dort steht, ist mein Chef.', 'Der Mann, der dort steht, ist mein Chef.'], ['Das ist das Buch, das ich habe gelesen.', 'Das ist das Buch, das ich gelesen habe.'], ['Die Frau, der ich kenne, heißt Eva.', 'Die Frau, die ich kenne, heißt Eva.']]],
      trennbare_verben: ['Trennbare Verben', 'Im Hauptsatz steht die Vorsilbe am Ende.', [['Ich aufstehe um sieben Uhr.', 'Ich stehe um sieben Uhr auf.'], ['Er anruft seine Mutter.', 'Er ruft seine Mutter an.'], ['Wir einkaufen am Samstag.', 'Wir kaufen am Samstag ein.']]],
    },
    en: {
      zeitform: ['Verb tenses', 'Add -s after he/she/it. After "did not" use the base form.', [['She go to work by bus.', 'She goes to work by bus.'], ["I didn't went to the party.", "I didn't go to the party."], ['They was very tired.', 'They were very tired.'], ['I have seen him yesterday.', 'I saw him yesterday.']]],
      praeposition: ['Prepositions', 'on + days, in + months and years, at + times; listen to, depend on, interested in.', [['We meet in Monday.', 'We meet on Monday.'], ['It depends of the weather.', 'It depends on the weather.'], ['I listen music every day.', 'I listen to music every day.'], ['She is interested on art.', 'She is interested in art.']]],
      artikel: ['Articles', '"an" before a vowel sound; no article for things in general.', [['He is a old friend.', 'He is an old friend.'], ['She is doctor.', 'She is a doctor.'], ['I waited a hour.', 'I waited an hour.']]],
      wortstellung: ['Word order', 'Subject – verb – object – place – time. In questions the auxiliary comes first.', [['I like very much this film.', 'I like this film very much.'], ['Where you live?', 'Where do you live?'], ['She speaks well English.', 'She speaks English well.']]],
      konnektor: ['Linking words', 'Use "because" + subject + verb, and "despite" + noun or -ing.', [['I stayed at home because the rain.', 'I stayed at home because of the rain.'], ['Although it was late, but we went out.', 'Although it was late, we went out.'], ['Despite it was cold, we swam.', 'Although it was cold, we swam.']]],
      passiv: ['The passive', 'be + past participle.', [['The house was build in 1990.', 'The house was built in 1990.'], ['English is speak here.', 'English is spoken here.'], ['The letters was sent.', 'The letters were sent.']]],
      relativsatz: ['Relative clauses', '"who" for people, "which" for things.', [['The man which lives here is nice.', 'The man who lives here is nice.'], ['The book who I bought is good.', 'The book which I bought is good.'], ['That is the girl who she helped me.', 'That is the girl who helped me.']]],
      konjunktiv_ii: ['Conditionals', 'If + past simple, would + infinitive.', [['If I would have money, I would travel.', 'If I had money, I would travel.'], ['If it will rain, we stay at home.', 'If it rains, we will stay at home.'], ['I would went with you.', 'I would go with you.']]],
      other: ['Common mistakes', 'These mistakes are very frequent in the exam.', [['I am agree with you.', 'I agree with you.'], ['She gave me many advices.', 'She gave me a lot of advice.'], ['I have 20 years.', 'I am 20 years old.'], ['This is more better.', 'This is better.']]],
    },
  };
  function drillFor(lang, category) {
    const set = DRILLS[langOf(lang)];
    return set[category] || (langOf(lang) === 'en' ? set.other : set.wortstellung);
  }
  function grammarDrill({ lang, category, examples } = {}) {
    const de = langOf(lang) === 'de';
    const own = (examples || []).filter((e) => e?.original && e?.correction && words(e.original).length >= 3).slice(0, 2)
      .map((e) => ({ prompt: e.original, expected: e.correction, context: de ? 'Aus Ihrem eigenen Text' : 'From your own writing' }));
    const [title, tip, items] = drillFor(lang, category);
    return [...own, ...items.map(([prompt, expected]) => ({ prompt, expected, context: `${title}: ${tip}` }))];
  }
  function grammarCoaching(lang, weakTags, sampleMistakes) {
    const slugs = [...(weakTags || []), ...(sampleMistakes || []).map((m) => m?.tag)].map((t) => String(t || '').toLowerCase());
    const alias = { konjunktiv_ii: /konjunktiv|conditional/, relativsatz: /relativ/, trennbare_verben: /trennbar/, praeposition: /praep|präp|prepos/, zeitform: /perfekt|tense|past|present|zeit|futur/, konnektor: /konnektor|connector|linking|nebensatz/, passiv: /passiv/, kasus: /kasus|dativ|akkusativ/, artikel: /artikel|article/, adjektivdeklination: /adjektiv/, wortstellung: /wortstell|word-order/ };
    const set = DRILLS[langOf(lang)];
    const picked = Object.keys(set).filter((k) => alias[k] && slugs.some((s) => alias[k].test(s))).slice(0, 4);
    const use = picked.length ? picked : Object.keys(set).slice(0, 2);
    return { topics: use.map((k) => ({ tag: k, title: set[k][0], explanation: set[k][1], examples: set[k][2].slice(0, 2).map((x) => x[1]), tip: set[k][1] })) };
  }

  // ── Vocabulary phrases ────────────────────────────────────────────────
  /** Sentence frames that stay correct for any noun / verb / adjective. */
  function phraseFor(word, lang) {
    const res = V?.resolveSurface?.(word, '', { lang, level: 'B1' }) || {};
    const bare = String(word).replace(/^(der|die|das|to|the|a|an|sich)\s+/i, '').trim();
    const mk = (full, blankToken, blankPos) => ({ targetWord: word, full, blankToken, blankPos, tokens: full.split(/\s+/) });
    if (lang === 'de') {
      if (res.verified && res.pos === 'noun') {
        const art = res.pluralOnly ? 'die' : res.article;
        return mk(`Heute sprechen wir im Kurs über ${art === 'der' ? 'den' : art} ${res.lemma}.`, res.lemma, 'noun');
      }
      if (res.verified && res.pos === 'verb' && !res.reflexive && res.prefixType !== 'separable' && !['sein', 'haben', 'werden'].includes(res.lemma)) return mk(`Ich möchte heute nicht mehr ${res.lemma}.`, res.lemma, 'verb');
      if (res.verified && res.pos === 'adjective') return mk(`Meine Freunde finden das ziemlich ${res.lemma}.`, res.lemma, 'adjective');
    } else {
      if (res.verified && res.pos === 'noun') return mk(`Today we are going to talk about the ${res.lemma}.`, res.lemma, 'noun');
      if (res.verified && res.pos === 'verb' && !/\s/.test(res.lemma) && res.lemma !== 'be') return mk(`I would like to ${res.lemma} more often.`, res.lemma, 'verb');
      if (res.verified && res.pos === 'adjective') return mk(`My friends think it is very ${res.lemma}.`, res.lemma, 'adjective');
    }
    // Unknown word: a sentence about the word itself is right for every part of speech.
    return lang === 'de'
      ? mk(`Das neue Wort in meinem Heft heißt ${bare}.`, bare, 'other')
      : mk(`The new word in my notebook is ${bare}.`, bare, 'other');
  }
  function phrases(list, { lang, count = 4 } = {}) {
    const lg = langOf(lang);
    return [...new Set(list || [])].filter((w) => !/\s/.test(String(w).replace(/^(der|die|das|to|the|a|an|sich)\s+/i, ''))).slice(0, Math.min(5, Math.max(3, count))).map((w) => phraseFor(w, lg));
  }

  // ── Speaking partner ──────────────────────────────────────────────────
  const TALK = {
    de: {
      open: { 1: 'Hallo! Wir sollen zusammen etwas planen. Hast du schon eine Idee?', 2: 'Hallo! Ich höre dir gern zu. Fang bitte an.', 3: 'Danke für deine Präsentation, das war interessant. Was ist für dich am wichtigsten?' },
      agree: ['Das ist eine gute Idee.', 'Ja, das finde ich auch gut.', 'Einverstanden.', 'Interessant, das wusste ich nicht.'],
      disagree: ['Hm, ich bin nicht ganz sicher.', 'Das kann ich verstehen, aber ich sehe es etwas anders.'],
      ask: { 1: ['Wann sollen wir uns treffen?', 'Wie kommen wir dorthin?', 'Wer kann was mitbringen?', 'Was kostet das ungefähr?', 'Was machen wir, wenn das Wetter schlecht ist?', 'Sollen wir noch jemanden einladen?'], 2: ['Kannst du ein Beispiel nennen?', 'Wie ist das in deinem Heimatland?', 'Welche Nachteile gibt es?', 'Was ist deine eigene Meinung?'], 3: ['Warum denkst du das?', 'Hast du das selbst erlebt?', 'Was würdest du anderen empfehlen?', 'Wie ist das in deinem Heimatland?'] },
      more: 'Kannst du das bitte genauer erklären?', short: 'Ich mag das auch, zum Beispiel am Wochenende mit Freunden.', end: 'Gut, dann sind wir uns einig. Vielen Dank für das Gespräch!',
    },
    en: {
      open: { 1: "Hello! Let's talk. Can you tell me something about yourself?", 2: "Hello! I'm listening. Please start when you are ready.", 3: "Shall we talk about the different ideas? Which one do you like best?", 4: 'So, what do you think about this topic?' },
      agree: ["That's a good idea.", 'Yes, I think so too.', 'I agree with you.', "That's interesting."],
      disagree: ["Hmm, I'm not so sure.", 'I see what you mean, but I have a different opinion.'],
      ask: { 1: ['What do you usually do at weekends?', 'Why do you like it?', 'Who do you do it with?', 'How often do you do that?'], 2: ['What else can you see?', 'How do you think the people are feeling?', 'What might happen next?'], 3: ['What about the other options?', 'Is that expensive?', 'Which one would be best for young people?', 'Shall we decide now?'], 4: ['Why do you think so?', 'Do your friends think the same?', 'Has it changed in recent years?', 'Would you recommend it?'] },
      more: 'Could you say a bit more about that?', short: 'I like it too, for example at weekends with friends.', end: "Great, I think we've finished. Thank you for talking to me!",
    },
  };
  /** Scripted partner: reacts to length and question marks, never pretends to understand more. */
  function partnerReply({ lang, teil, personaId, turns }) {
    const T = TALK[langOf(lang)];
    const asks = T.ask[teil] || T.ask[3];
    const n = (turns || []).filter((t) => t.role === 'partner').length;
    const last = [...(turns || [])].reverse().find((t) => t.role === 'user');
    if (!last) return T.open[teil] || T.open[1];
    const users = (turns || []).filter((t) => t.role === 'user').length;
    if (users > asks.length) return T.end;
    if (words(last.text).length < 5) return T.more;
    const react = users % 3 === 0 ? T.disagree[users % T.disagree.length] : T.agree[users % T.agree.length];
    const q = asks[(users - 1) % asks.length];
    if (personaId === 'quiet') return n % 2 ? react : q;
    return [react, personaId === 'talkative' ? T.short : '', q].filter(Boolean).join(' ');
  }

  function oralTask(lang, list) {
    const w = (list || []).slice(0, 4).join(', ');
    return langOf(lang) === 'de'
      ? { text: `Erzählen Sie etwa eine Minute von einem Tag in Ihrem Alltag. Benutzen Sie dabei diese Wörter: ${w}. Sagen Sie auch, was Ihnen gefallen hat und warum.`, hints: ['Zuerst …, dann …, am Ende …', 'Mir hat gefallen, dass …', 'Ich finde das wichtig, weil …'] }
      : { text: `Talk for about one minute about a day in your life. Use these words: ${w}. Say what you liked and why.`, hints: ['First …, then …, in the end …', 'I liked it because …', 'I think it is important that …'] };
  }

  return { correctText, evaluateWriting, evaluateSpeaking, grammarDrill, grammarCoaching, phrases, partnerReply, oralTask, NOTE };
})();

if (typeof window !== 'undefined') window.OfflineTutor = OfflineTutor;
if (typeof module !== 'undefined') module.exports = OfflineTutor;
