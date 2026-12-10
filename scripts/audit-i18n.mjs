// Language audit: finds visible text that is not switched between Arabic and French.
// Heuristic report, run with: npm run audit:i18n
// A line counts as "covered" when it uses tx(), a labels object, or a language condition.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = 'src';
const SKIP = new Set(['LanguageBoundary.jsx', 'storage.js', 'printDocs.js', 'stockAllocation.js', 'App.jsx', 'main.jsx', 'theme.css', 'styles.css']);
const ARABIC = /[\u0600-\u06FF]/;
const FRENCH_ACCENT = /[éèêàçùôâîœ]|\b(Enregistr|Choisir|Sélection|Supprimer|Modifier|Aucun|Aucune|Une |Voir |Ajouter|Retour|Valider|Fermer|Imprimer)/;
const COVERED = /\btx\(|\bt\[|labels\.|language\s*===?|ar\s*\?|lang\s*===?|\?\s*['"`]|\bmode\s*===?/;
const LITERAL_KEY = /^\s*[A-Za-z_]+\s*:\s*['"`]/; // dictionary entries such as  key: 'texte'

const report = [];
for (const file of readdirSync(SRC).sort()) {
  if (!/\.jsx?$/.test(file) || SKIP.has(file) || /\.test\./.test(file)) continue;
  const lines = readFileSync(join(SRC, file), 'utf8').split('\n');
  const arabic = [], french = [];
  lines.forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('import ')) return;
    if (COVERED.test(line) || LITERAL_KEY.test(line)) return;
    if (ARABIC.test(line)) arabic.push(i + 1);
    else if (FRENCH_ACCENT.test(line)) french.push(i + 1);
  });
  if (arabic.length || french.length) report.push({ file, arabic, french });
}

let totalA = 0, totalF = 0;
console.log('\nAudit de la langue (heuristique)\n');
console.log('Fichier'.padEnd(34), 'Arabe non traduit'.padEnd(20), 'Français non traduit');
console.log('-'.repeat(78));
for (const r of report) {
  totalA += r.arabic.length; totalF += r.french.length;
  console.log(r.file.padEnd(34), String(r.arabic.length).padEnd(20), String(r.french.length));
}
console.log('-'.repeat(78));
console.log('Total'.padEnd(34), String(totalA).padEnd(20), String(totalF));
console.log('\nLignes à corriger (premières 8 par fichier) :');
for (const r of report) {
  const shown = [...r.arabic.map(n => ['ar', n]), ...r.french.map(n => ['fr', n])].slice(0, 8);
  if (shown.length) console.log(' ' + r.file + ' : ' + shown.map(([k, n]) => k + ':' + n).join(', '));
}
console.log('\nLes lignes marquées ici doivent passer par tx() ou par le dictionnaire de langue.\n');
