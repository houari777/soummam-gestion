// Generates build/icon.png (1024×1024) from the logo, so the installers get the Soummam icon
// without committing a binary file. electron-builder converts the PNG to .ico on Windows builds.
import sharp from 'sharp';
import { existsSync, mkdirSync } from 'node:fs';

const out = 'build/icon.png';
if (existsSync(out)) {
  console.log('Icône déjà présente : ' + out);
  process.exit(0);
}
mkdirSync('build', { recursive: true });
await sharp('public/logo.svg', { density: 300 })
  .resize(1024, 1024)
  .png()
  .toFile(out);
console.log('Icône générée : ' + out);
