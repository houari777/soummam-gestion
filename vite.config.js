import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Which "poste" this build is for: 'achats' (Achats & Stock) or 'ventes' (Ventes & Distribution).
// Set by scripts/build-postes.mjs; defaults to 'achats' for plain `npm run dev`.
const poste = process.env.SOUMMAM_POSTE === 'ventes' ? 'ventes' : 'achats';

export default defineConfig({
  plugins: [react({ jsxRuntime: 'automatic' })],
  define: {
    __SOUMMAM_POSTE__: JSON.stringify(poste),
  },
});
