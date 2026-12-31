# Dictionary data

`de-es.json`, `de-en.json` and `en-es.json` are derived from **WikDict** (https://www.wikdict.com),
built from Wiktionary via DBnary, and are distributed under
**Creative Commons Attribution-ShareAlike** (https://creativecommons.org/licenses/by-sa/4.0/).

Changes: reduced to the words used in LexiCoil exams, filtered by cross-checking a second
dictionary, and completed by hand (`overrides.json`). Rebuild: `scripts/build-beta-dictionary.mjs`.

Articles and plurals of German nouns: WikDict `de.sqlite3`, same licence, added by
`scripts/add-dictionary-articles.mjs` (run it after the build).
