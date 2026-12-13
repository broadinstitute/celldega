/* global require */

// Turning TRX or CELL on hides neighborhoods (text_buttons.js). A Yearbook has
// no neighborhoods layer, so hiding it must do nothing rather than throw.

const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.join(__dirname, '../deck-gl/layers/nbhd_layer.js'),
  'utf8'
);
const body = source.match(
  /export const toggle_nbhd_layer_visibility = [\s\S]*?\n};/
)[0];
const toggle_nbhd_layer_visibility = new Function(
  `${body.replace('export const ', 'const ')}
  return toggle_nbhd_layer_visibility;`
)();

describe('toggle_nbhd_layer_visibility', () => {
  test('does nothing without a neighborhoods layer (a Yearbook)', () => {
    const layers_obj = { nbhd_layer: null };
    expect(() => toggle_nbhd_layer_visibility(layers_obj, false)).not.toThrow();
    expect(layers_obj.nbhd_layer).toBeNull();
  });

  test('sets the layer visibility', () => {
    const layers_obj = {
      nbhd_layer: { clone: (props) => ({ props, clone: () => null }) },
    };
    toggle_nbhd_layer_visibility(layers_obj, false);
    expect(layers_obj.nbhd_layer.props).toEqual({ visible: false });
  });
});
