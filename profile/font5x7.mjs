// 5x7 pixel font. Each glyph is five column bytes in hex, lowest bit at the top.
const COLUMNS = {
  A: '7e1111117e', B: '7f49494936', C: '3e41414122', D: '7f4141413e', E: '7f49494941', F: '7f09090901', G: '3e4149497a',
  H: '7f0808087f', I: '00417f4100', J: '2040413f01', K: '7f08142241', L: '7f40404040', M: '7f020c027f', N: '7f0408107f',
  O: '3e4141413e', P: '7f09090906', Q: '3e4151215e', R: '7f09192946', S: '2649494932', T: '01017f0101', U: '3f4040403f',
  V: '1f2040201f', W: '3f4038403f', X: '6314081463', Y: '0304780403', Z: '6151494543',
  a: '2054545478', b: '7f48444438', c: '3844444420', d: '384444487f', e: '3854545418', f: '087e090102', g: '0c5252523e',
  h: '7f08040478', i: '00447d4000', j: '2040443d00', k: '7f10284400', l: '00417f4000', m: '7c04180478', n: '7c08040478',
  o: '3844444438', p: '7c14141408', q: '081414187c', r: '7c08040408', s: '4854545420', t: '043f444020', u: '3c4040207c',
  v: '1c2040201c', w: '3c4030403c', x: '4428102844', y: '0c5050503c', z: '4464544c44',
  0: '3e5149453e', 1: '00427f4000', 2: '4261514946', 3: '2141454b31', 4: '1814127f10', 5: '2745454539', 6: '3c4a494930',
  7: '0171090503', 8: '3649494936', 9: '064949291e', '-': '0808080808', _: '4040404040', '.': '0060600000', ' ': '0000000000',
};

/** Lit pixels of `text` as [column, row] pairs, plus the total width in columns. */
export function pixels(text) {
  // Letters without a glyph lose their accent (Đ becomes D) and otherwise fail loudly.
  const plain = text.replace(/Đ/g, 'D').replace(/đ/g, 'd').normalize('NFD').replace(/\p{M}/gu, '');
  const lit = [];
  [...plain].forEach((char, i) => {
    const glyph = COLUMNS[char];
    if (!glyph) throw new Error(`config.json: the pixel font has no "${char}" (used in name)`);
    for (let c = 0; c < 5; c++) {
      const bits = parseInt(glyph.slice(c * 2, c * 2 + 2), 16);
      for (let r = 0; r < 7; r++) if (bits & (1 << r)) lit.push([i * 6 + c, r]);
    }
  });
  return { lit, columns: [...plain].length * 6 - 1 };
}
