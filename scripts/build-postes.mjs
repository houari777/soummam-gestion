// Builds one or both postes: Achats & Stock and Ventes & Distribution.
// Usage: node scripts/build-postes.mjs [achats|ventes]   (no argument = both)
import { execSync } from 'node:child_process';

const ALLOWED = ['achats', 'ventes'];
const requested = process.argv[2];
const postes = requested ? [requested] : ALLOWED;

for (const poste of postes) {
  if (!ALLOWED.includes(poste)) {
    console.error(`Poste inconnu: ${poste}. Valeurs possibles: ${ALLOWED.join(', ')}.`);
    process.exit(1);
  }
  const env = { ...process.env, SOUMMAM_POSTE: poste };
  console.log(`\n== Build du poste : ${poste} ==`);
  execSync('node scripts/make-icon.mjs', { stdio: 'inherit', env });
  // vite empties dist/ on each build, so the two builds run one after the other.
  execSync('npx vite build --base=./', { stdio: 'inherit', env });
  execSync('npx electron-builder --win nsis --publish never --config electron-builder.config.cjs', { stdio: 'inherit', env });
}
