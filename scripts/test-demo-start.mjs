#!/usr/bin/env node
/** Regression: Goethe B1 demo must render after Start, not "Demo data error." */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'demo.html'), 'utf8');
const embedded = html.match(/<script type="application\/json" id="demo-embedded-exam">([\s\S]*?)<\/script>/);
if (!embedded) throw new Error('demo.html: embedded exam JSON missing');
const exam = JSON.parse(embedded[1]);
if (exam.lang !== 'de' || exam.level !== 'B1') throw new Error('demo.html: embedded exam must be Goethe B1');

const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const appScript = scripts.find((s) => s.includes('loadEmbeddedExam'));
if (!appScript) throw new Error('demo.html: inline demo app script missing');

function element(id) {
  return {
    id,
    innerHTML: '',
    textContent: id === 'demo-embedded-exam' ? embedded[1] : '',
    dataset: {},
    classList: { toggle() {} },
    addEventListener() {},
    querySelectorAll() { return []; },
  };
}
const elements = new Map();
const document = {
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, element(id));
    return elements.get(id);
  },
};
const context = {
  console,
  document,
  localStorage: { getItem: () => null, setItem() {} },
  location: { search: '?lang=de&level=B1', pathname: '/demo.html' },
  history: { replaceState() {} },
  URLSearchParams,
  setTimeout: () => 0,
};
context.window = context;
vm.runInNewContext(appScript, context, { filename: 'demo.html:inline' });

const rendered = elements.get('root').innerHTML;
if (rendered.includes('Demo data error.')) throw new Error('Goethe B1 demo rendered "Demo data error."');
if (!rendered.includes('Goethe-Zertifikat B1')) throw new Error('Goethe B1 demo did not render the exam');
if (!rendered.includes('Cambridge B1')) throw new Error('Goethe B1 demo did not render Cambridge B1 note');
console.log('PASS demo Goethe B1 starts and renders');
