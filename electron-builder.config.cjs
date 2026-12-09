// electron-builder configuration. The poste is chosen by the SOUMMAM_POSTE environment variable.
// Each poste gets its own product name, app id and data folder, so both can be installed side by side.
const POSTES = {
  achats: {
    productName: 'Soummam Achats & Stock',
    appId: 'dz.houari.soummam.achats',
    shortcutName: 'Soummam Achats & Stock',
    artifactName: 'Soummam-Achats-Setup-${version}.${ext}'
  },
  ventes: {
    productName: 'Soummam Ventes & Distribution',
    appId: 'dz.houari.soummam.ventes',
    shortcutName: 'Soummam Ventes & Distribution',
    artifactName: 'Soummam-Ventes-Setup-${version}.${ext}'
  }
};

const poste = process.env.SOUMMAM_POSTE || 'achats';
const settings = POSTES[poste];
if (!settings) throw new Error(`Poste inconnu: ${poste}. Valeurs possibles: achats, ventes.`);

module.exports = {
  appId: settings.appId,
  productName: settings.productName,
  directories: { output: 'release' },
  files: ['dist/**/*', 'electron/**/*', 'package.json'],
  asar: true,
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    artifactName: settings.artifactName
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: settings.shortcutName
  }
};
