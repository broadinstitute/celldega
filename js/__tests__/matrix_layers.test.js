/* global require */

describe('get_mat_layers_list', () => {
  let get_mat_layers_list;
  let layer_filter;
  let track_selected_tile;
  let select_tile;
  let clear_selected_tile;

  beforeAll(() => {
    const fs = require('fs');
    const path = require('path');

    const source = fs
      .readFileSync(
        path.join(__dirname, '../deck-gl/matrix/matrix_layers.js'),
        'utf8'
      )
      .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '')
      .replace(/^export const /gm, 'const ');

    const shims = `
      const crop_fade_signature = () => '';
      const crop_filter_signature = () => '';
      // A tile's edges, by axis and index (null: cropped away).
      const get_axis_edge_positions = (viz_state, axis, index) =>
        viz_state.edges?.[axis]?.[index] ?? null;
      class PathLayer {
        constructor(props) {
          this.id = props.id;
          this.props = props;
        }
      }
    `;
    const code = `${shims}\n${source}\nmodule.exports = { get_mat_layers_list, layer_filter, track_selected_tile, select_tile, clear_selected_tile };`;
    const module = { exports: {} };
    new Function('module', 'exports', code)(module, module.exports);
    ({
      get_mat_layers_list,
      layer_filter,
      track_selected_tile,
      select_tile,
      clear_selected_tile,
    } = module.exports);
  });

  const make_layer = (id) => ({
    id,
    props: {
      transitions: {
        getPosition: { duration: 250 },
      },
    },
    clone(props = {}) {
      return {
        ...this,
        props: {
          ...this.props,
          ...props,
        },
        clone: this.clone,
      };
    },
  });

  test('snaps annotation transitions without changing matrix body or dendrograms', () => {
    const layers_mat = {
      mat_layer: make_layer('mat-layer'),
      row_cat_layer: make_layer('row-layer'),
      col_cat_layer: make_layer('col-layer'),
      row_label_layer: make_layer('row-label-layer'),
      col_label_layer: make_layer('col-label-layer'),
      row_dendro_layer: make_layer('row-dendro-layer'),
      col_dendro_layer: make_layer('col-dendro-layer'),
      row_attr_label_layer: make_layer('row-attr-label-layer'),
      col_attr_label_layer: make_layer('col-attr-label-layer'),
    };

    const layers = get_mat_layers_list(layers_mat, {
      snap_annotations: true,
    });
    const by_id = new Map(layers.map((layer) => [layer.id, layer]));

    expect(by_id.get('mat-layer').props.transitions).not.toBe(false);
    expect(by_id.get('row-dendro-layer').props.transitions).not.toBe(false);
    expect(by_id.get('col-dendro-layer').props.transitions).not.toBe(false);
    expect(by_id.get('row-layer').props.transitions).toBe(false);
    expect(by_id.get('col-layer').props.transitions).toBe(false);
    expect(by_id.get('row-label-layer').props.transitions).toBe(false);
    expect(by_id.get('col-label-layer').props.transitions).toBe(false);
    expect(by_id.get('row-attr-label-layer').props.transitions).toBe(false);
    expect(by_id.get('col-attr-label-layer').props.transitions).toBe(false);
  });

  test('includes and routes temporary tree layers through overlay views', () => {
    const layers_mat = {
      mat_layer: make_layer('mat-layer'),
      row_cat_layer: make_layer('row-layer'),
      col_cat_layer: make_layer('col-layer'),
      row_label_layer: make_layer('row-label-layer'),
      col_label_layer: make_layer('col-label-layer'),
      row_dendro_layer: make_layer('row-dendro-layer'),
      col_dendro_layer: make_layer('col-dendro-layer'),
      dendro_tree_background_layer: make_layer('dendro-tree-background-layer'),
      row_dendro_tree_branches_layer: make_layer(
        'row-dendro-tree-branches-layer'
      ),
      col_dendro_tree_branches_layer: make_layer(
        'col-dendro-tree-branches-layer'
      ),
      dendro_tree_water_layer: make_layer('dendro-tree-water-layer'),
      dendro_tree_cut_outline_layer: make_layer(
        'dendro-tree-cut-outline-layer'
      ),
      dendro_tree_cut_layer: make_layer('dendro-tree-cut-layer'),
      dendro_tree_caption_layer: make_layer('dendro-tree-caption-layer'),
    };
    const layers = get_mat_layers_list(layers_mat);
    expect(layers.map((layer) => layer.id)).toEqual(
      expect.arrayContaining([
        'dendro-tree-background-layer',
        'row-dendro-tree-branches-layer',
        'col-dendro-tree-branches-layer',
        'dendro-tree-water-layer',
        'dendro-tree-caption-layer',
      ])
    );
    expect(
      layer_filter({
        viewport: { id: 'dendro_tree_rows' },
        layer: layers_mat.row_dendro_tree_branches_layer,
      })
    ).toBe(true);
    expect(
      layer_filter({
        viewport: { id: 'matrix' },
        layer: layers_mat.row_dendro_tree_branches_layer,
      })
    ).toBe(false);
    expect(
      layer_filter({
        viewport: { id: 'dendro_tree_foreground' },
        layer: layers_mat.dendro_tree_caption_layer,
      })
    ).toBe(true);
  });

  describe('the clicked tile', () => {
    const setup = () => {
      const layers_mat = { mat_layer: make_layer('mat-layer') };
      const viz_state = {
        mat: {},
        layers_mat,
        deck_mat: { setProps: jest.fn() },
        edges: { row: { 3: [40, 50] }, col: { 7: [70, 80] } },
      };
      track_selected_tile(layers_mat, viz_state);
      const outline = () =>
        get_mat_layers_list(layers_mat).find(
          (layer) => layer?.id === 'selected-tile-layer'
        );
      return { layers_mat, viz_state, outline };
    };

    test('is outlined where it is, in the matrix view only', () => {
      const { viz_state, outline } = setup();
      expect(outline()).toBeUndefined();

      select_tile(viz_state, 3, 7);
      const layer = outline();
      expect(layer.props.data).toEqual([
        [
          [70, 40],
          [80, 40],
          [80, 50],
          [70, 50],
          [70, 40],
        ],
      ]);
      expect(layer.props.getColor).toEqual([47, 116, 255, 255]);
      expect(viz_state.deck_mat.setProps).toHaveBeenCalled();
      expect(layer_filter({ viewport: { id: 'matrix' }, layer })).toBe(true);
      expect(layer_filter({ viewport: { id: 'rows' }, layer })).toBe(false);
    });

    test('is redrawn only when a reorder or crop moves it, and gone when hidden', () => {
      const { viz_state, outline } = setup();
      select_tile(viz_state, 3, 7);
      const first = outline();
      expect(outline()).toBe(first); // e.g. every frame of a pan

      viz_state.edges.col[7] = [10, 20]; // reordered
      expect(outline()).not.toBe(first);
      expect(outline().props.data[0][0]).toEqual([10, 40]);

      viz_state.edges.row[3] = null; // cropped away
      expect(outline()).toBeUndefined();
    });

    test('is cleared by another click', () => {
      const { viz_state, outline } = setup();
      select_tile(viz_state, 3, 7);
      viz_state.deck_mat.setProps.mockClear();

      clear_selected_tile(viz_state);
      expect(outline()).toBeUndefined();
      expect(viz_state.deck_mat.setProps).toHaveBeenCalledTimes(1);

      clear_selected_tile(viz_state); // nothing to clear: no redraw
      expect(viz_state.deck_mat.setProps).toHaveBeenCalledTimes(1);
    });

    test('is a new layer after it left the layer list (deck.gl finalized the old one)', () => {
      const { viz_state, outline } = setup();
      select_tile(viz_state, 3, 7);
      const first = outline();

      clear_selected_tile(viz_state);
      expect(outline()).toBeUndefined();
      select_tile(viz_state, 3, 7); // the same tile, where it was
      const second = outline();
      expect(second).not.toBe(first);
      expect(second.props.data).toEqual(first.props.data);

      const edges = viz_state.edges.row[3];
      viz_state.edges.row[3] = null; // cropped away
      expect(outline()).toBeUndefined();
      viz_state.edges.row[3] = edges; // and back
      expect(outline()).not.toBe(second);
    });
  });
});
