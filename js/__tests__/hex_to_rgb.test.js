/* global require */

describe('hexToRgb', () => {
  let hexToRgb;

  beforeAll(() => {
    const fs = require('fs');
    const path = require('path');

    const source = fs
      .readFileSync(path.join(__dirname, '../utils/hexToRgb.js'), 'utf8')
      .replace(/^export const /gm, 'const ');
    const code = `${source}\nmodule.exports = { hexToRgb };`;
    const module = { exports: {} };
    new Function('module', 'exports', code)(module, module.exports);
    ({ hexToRgb } = module.exports);
  });

  it('reads #rrggbb and #rgb', () => {
    expect(hexToRgb('#008268')).toEqual([0, 130, 104]);
    expect(hexToRgb('a0b')).toEqual([170, 0, 187]);
  });

  it('ignores the alpha of #rrggbbaa and #rgba (Scanpy palettes can carry it)', () => {
    expect(hexToRgb('#008268ff')).toEqual([0, 130, 104]);
    expect(hexToRgb('#00826800')).toEqual([0, 130, 104]);
    expect(hexToRgb('#a0bf')).toEqual([170, 0, 187]);
  });

  it('falls back to black for other lengths', () => {
    expect(hexToRgb('#12345')).toEqual([0, 0, 0]);
    expect(hexToRgb('')).toEqual([0, 0, 0]);
  });
});
