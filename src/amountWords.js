// Amount in French words for Algerian invoices, e.g.
// "Arrêtée la présente facture à la somme de : deux mille trois cent quarante-cinq dinars algériens et cinquante centimes."
// Amounts are given in dinars (DA) with up to two decimals.

const UNITS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix',
  'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
const TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante'];

export function frNumber(n) {
  if (!Number.isInteger(n) || n < 0 || n >= 1e9) throw new RangeError('Nombre hors limite : ' + n);
  if (n < 20) return UNITS[n];
  if (n < 70) {
    const d = Math.floor(n / 10), u = n % 10;
    if (u === 0) return TENS[d];
    if (u === 1) return TENS[d] + ' et un';
    return TENS[d] + '-' + UNITS[u];
  }
  if (n < 80) {
    const r = n - 60;
    if (r === 11) return 'soixante et onze';
    return 'soixante-' + frNumber(r);
  }
  if (n < 100) {
    if (n === 80) return 'quatre-vingts';
    return 'quatre-vingt-' + frNumber(n - 80);
  }
  if (n < 1000) {
    const c = Math.floor(n / 100), r = n % 100;
    if (r === 0) return c > 1 ? UNITS[c] + ' cents' : 'cent';
    return (c > 1 ? UNITS[c] + ' cent' : 'cent') + ' ' + frNumber(r);
  }
  if (n < 1e6) {
    const k = Math.floor(n / 1000), r = n % 1000;
    const head = k > 1 ? frNumber(k) + ' mille' : 'mille';
    return r ? head + ' ' + frNumber(r) : head;
  }
  const m = Math.floor(n / 1e6), r = n % 1e6;
  const head = frNumber(m) + (m > 1 ? ' millions' : ' million');
  return r ? head + ' ' + frNumber(r) : head;
}

export function amountInWordsDZD(amount) {
  const cents = Math.round(Number(amount) * 100);
  if (!Number.isFinite(cents) || cents < 0) throw new RangeError('Montant invalide : ' + amount);
  const dinars = Math.floor(cents / 100), centimes = cents % 100;
  let dinarWords = frNumber(dinars);
  // "un million de dinars" when the amount is an exact number of millions.
  const ofMillions = dinars >= 1e6 && dinars % 1e6 === 0 ? ' de' : '';
  let text = dinarWords + ofMillions + ' dinar' + (dinars > 1 ? 's' : '') + ' algérien' + (dinars > 1 ? 's' : '');
  if (centimes) text += ' et ' + frNumber(centimes) + ' centime' + (centimes > 1 ? 's' : '');
  const sentence = text.charAt(0).toUpperCase() + text.slice(1);
  return 'Arrêtée la présente facture à la somme de : ' + sentence + '.';
}
