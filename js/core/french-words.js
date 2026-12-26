(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});

  /**
   * Convert a monetary amount (MAD) into standard Moroccan French invoice wording.
   * Rounds total cents first so values like 1999.999 never overflow to "undefined centimes".
   */
  function numberToFrenchWords(num) {
    const totalCents = Math.round(Math.max(0, Number(num) || 0) * 100);
    const n = Math.floor(totalCents / 100);
    const cents = totalCents % 100;
    const units = [
      '', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf',
      'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept',
      'dix-huit', 'dix-neuf'
    ];
    const tens = [
      '', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante',
      'quatre-vingt', 'quatre-vingt'
    ];

    function u100(x) {
      if (x < 20) return units[x];
      const t = Math.floor(x / 10);
      const u = x % 10;
      if (t === 7 || t === 9) {
        return tens[t] + (u === 1 && t === 7 ? '-et-' : '-') + units[10 + u];
      }
      if (u === 0) return tens[t] + (t === 8 ? 's' : '');
      return tens[t] + (u === 1 && t !== 8 ? '-et-' : '-') + units[u];
    }

    function u1000(x) {
      const h = Math.floor(x / 100);
      const r = x % 100;
      if (h === 0) return u100(r);
      const hStr = (h === 1 ? 'cent' : units[h] + ' cent') + (r === 0 && h > 1 ? 's' : '');
      return r === 0 ? hStr : hStr + ' ' + u100(r);
    }

    function convert(x) {
      if (x === 0) return 'zéro';
      const parts = [];
      const mil = Math.floor(x / 1000000);
      const remMil = x % 1000000;
      const th = Math.floor(remMil / 1000);
      const rem = remMil % 1000;
      if (mil > 0) parts.push(u1000(mil) + (mil > 1 ? ' millions' : ' million'));
      if (th > 0) parts.push(th === 1 ? 'mille' : u1000(th) + ' mille');
      if (rem > 0) parts.push(u1000(rem));
      return parts.join(' ');
    }

    const dirhams = convert(n);
    const out = dirhams.charAt(0).toUpperCase() + dirhams.slice(1) + (n > 1 ? ' dirhams' : ' dirham');
    return cents > 0 ? `${out} et ${u100(cents)} centime${cents > 1 ? 's' : ''}` : out;
  }

  NS.FrenchWords = { numberToFrenchWords };
})(window);
