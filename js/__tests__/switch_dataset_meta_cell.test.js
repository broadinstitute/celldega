/* global require */

// Switching datasets must rebuild meta_cell_id_set (switch_dataset.js):
// gene expression and boundary layers filter on it, so keeping the first
// dataset's cells hid every cell of the next one (#401).

const fs = require('fs');
const path = require('path');

const read_stripped = (rel_path) =>
  fs
    .readFileSync(path.join(__dirname, rel_path), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export const /gm, 'const ');

const shims = `
  const get_meta_cell_attrs = (name, meta_cell, prefix) => {
    if (meta_cell[name] !== undefined) return meta_cell[name];
    if (prefix && typeof name === 'string') {
      return meta_cell[name.substring(name.indexOf('_') + 1)];
    }
    return undefined;
  };
`;
const module_ = { exports: {} };
new Function(
  'module',
  `${shims}
${read_stripped('../ui/switch_dataset.js')}
module.exports = { set_meta_cell_cats };`
)(module_);
const { set_meta_cell_cats } = module_.exports;

const make_viz_state = (cell_names, extra = {}) => ({
  ...extra,
  cats: {
    inst_cell_attr: 'cell_type',
    meta_cell_attr: ['cell_type'],
    meta_cell: { a1: ['T'], a2: ['B'], b1: ['NK'], b2: ['T'] },
    meta_cell_id_set: new Set(['a1', 'a2']), // left over from dataset A
    cell_names_array: cell_names,
  },
});

describe('set_meta_cell_cats', () => {
  it('replaces the previous dataset cell set with the new cells', () => {
    const viz_state = make_viz_state(['b1', 'b2', 'unknown']);
    set_meta_cell_cats(viz_state);

    expect([...viz_state.cats.meta_cell_id_set]).toEqual(['b1', 'b2']);
    expect(viz_state.cats.cell_cats).toEqual(['NK', 'T', 'N.A.']);
  });

  it('matches prefixed cell names like the initial load', () => {
    const viz_state = make_viz_state(['ds_b1', 'ds_zzz'], {
      cell_name_prefix: true,
    });
    set_meta_cell_cats(viz_state);

    expect([...viz_state.cats.meta_cell_id_set]).toEqual(['ds_b1']);
    expect(viz_state.cats.cell_cats).toEqual(['NK', 'N.A.']);
  });
});
