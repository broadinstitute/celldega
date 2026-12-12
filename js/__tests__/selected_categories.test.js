/* global require */

// The category values a Clustergram click sends with the rows or columns it
// selects (matrix/selected_categories.js), e.g. the consensus neighborhoods of
// a dendrogram group of domains, for a linked Yearbook's consensus portrait.

const fs = require('fs');
const path = require('path');

const read = (file) =>
  fs
    .readFileSync(path.join(__dirname, '..', file), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export const /gm, 'const ');

const { selected_categories, set_sources } = new Function(
  `${read('global_variables/set_names.js')}
   ${read('matrix/selected_categories.js')}
   return { selected_categories, set_sources };`
)();

const viz_state = {
  col_nodes: [
    { name: 'a::0', 'cat-0': 'a', 'cat-1': 'nbhd_1', 'cat-2': 12 },
    { name: 'b::1', 'cat-0': 'b', 'cat-1': 'nbhd_1', 'cat-2': 30 },
    { name: 'b::2', 'cat-0': 'b', 'cat-1': 'nbhd_2', 'cat-2': 7 },
    { name: 'c::0', 'cat-0': 'c', 'cat-1': null, 'cat-2': 5 },
  ],
  attr: {
    names: { row: [], col: ['method', 'neighborhood', 'n_cells'] },
    cats: { row: [], col: ['method', 'neighborhood'] },
  },
};

test('each category track: its values among the selected, most common first', () => {
  expect(
    selected_categories(viz_state, 'col', ['b::2', 'a::0', 'b::1'])
  ).toEqual({ method: ['b', 'a'], neighborhood: ['nbhd_1', 'nbhd_2'] });
});

test('a track with no value among them, a numeric track and other axes are left out', () => {
  expect(selected_categories(viz_state, 'col', ['c::0'])).toEqual({
    method: ['c'],
  });
  expect(selected_categories(viz_state, 'col', [])).toEqual({});
  expect(selected_categories(viz_state, 'row', ['a::0'])).toEqual({});
});

test('the sources of an axis of sets, none for other names', () => {
  expect(set_sources(viz_state, 'col')).toEqual(['a', 'b', 'c']);
  expect(
    set_sources({ row_nodes: [{ name: 'CD3E' }, { name: 'MS4A1' }] }, 'row')
  ).toEqual([]);
});
