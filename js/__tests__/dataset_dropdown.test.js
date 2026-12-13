/* global require */

// The dataset menu beside IMG (ui/dataset_dropdown.js): a Landscape that shows
// one of several datasets at a time switches with it; with every dataset drawn
// at once (a grid, or a Yearbook's portraits of datasets) there is nothing to
// choose, so it is left out.

const fs = require('fs');
const path = require('path');

const strip = (source) =>
  source
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
    .replace(/^export const /gm, 'const ');

const { make_dataset_dropdown } = new Function(
  'switch_dataset',
  `${strip(fs.readFileSync(path.join(__dirname, '../ui/dataset_dropdown.js'), 'utf8'))}; return { make_dataset_dropdown };`
)(async () => {});

const viz_state = (extra = {}) => ({
  base_urls: [
    { url: 'https://host/P1', label: 'P1' },
    { url: 'https://host/P2', label: 'P2' },
  ],
  obs_store: {
    current_dataset_index: { get: () => 0, subscribe: () => () => {} },
    dataset_switching: { get: () => false },
  },
  ...extra,
});

describe('make_dataset_dropdown', () => {
  it('lists the datasets when one is shown at a time', () => {
    const menu = make_dataset_dropdown(viz_state(), {}, {});
    const labels = [...menu.querySelectorAll('option')].map(
      (option) => option.textContent
    );
    expect(labels).toEqual(['P1', 'P2']);
  });

  it('is left out when every dataset is drawn at once', () => {
    const menu = make_dataset_dropdown(
      viz_state({ dataset_grid: { grid: { rows: 1, cols: 2 } } }),
      {},
      {}
    );
    expect(menu).toBeNull();
  });

  it('is left out with one dataset', () => {
    const menu = make_dataset_dropdown(
      viz_state({ base_urls: [{ url: 'https://host/P1', label: 'P1' }] }),
      {},
      {}
    );
    expect(menu).toBeNull();
  });
});
