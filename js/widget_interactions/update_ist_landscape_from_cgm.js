import {
  force_set_selected_cats,
  update_cat,
  update_selected_cats,
} from '../global_variables/cat';
import { show_panel_attribute } from '../global_variables/cell_attributes';
import { update_cell_exp_array } from '../global_variables/cell_exp_array';
import { dataset_cell_names } from '../global_variables/dataset_cells';
import {
  is_current_gene_load,
  select_genes,
} from '../global_variables/select_genes';
import {
  force_set_selected_genes,
  update_selected_genes,
} from '../global_variables/selected_genes';
import { handleAsyncError } from '../temp_utils/errorHandler';
import { set_nbhd_button_color } from '../ui/nbhd_button';
import { refresh_layer } from '../utils/refresh_layer';
import { panel_of_categories } from '../viz/yearbook_panels';

import {
  select_nbhd_cloud_cluster_from_link,
  select_nbhd_cloud_clusters_from_link,
  select_nbhd_cloud_gene_from_link,
} from './nbhd_cloud_link';

/**
 * Whether `gene` is already shown within `cluster` alone: the tile of a
 * Clustergram of genes by clusters that was clicked last.
 */
export const is_same_gene_cluster = (cats, gene, cluster) =>
  cats.cat === gene &&
  Array.isArray(cats.selected_cats) &&
  cats.selected_cats.length === 1 &&
  String(cats.selected_cats[0]) === String(cluster);

const clear_selected_cells_if_needed = (viz_state) => {
  if ((viz_state.obs_store.selected_cells.get()?.length ?? 0) > 0) {
    viz_state.obs_store.selected_cells.set([]);
  }
};

/**
 * Helper to clear cell selection and reset to cluster mode.
 */
const reset_to_cluster_mode = (viz_state, layers_obj) => {
  viz_state.highlighted_cells = new Set();
  viz_state.obs_store.selected_cells.set([]);
  update_cat(viz_state.cats, 'cluster');
  update_selected_cats(viz_state.cats, [], viz_state.obs_store);
  update_selected_genes(viz_state.genes, [], viz_state.obs_store);
  viz_state.obs_store.viz_nbhd_layer.set(false);
  set_nbhd_button_color(viz_state, 'gray');
  refresh_layer(viz_state, layers_obj, 'cell_layer');
};

/**
 * Show `clusters` in cluster coloring. Selecting the same clusters again lets
 * them go only if clusters were already what was shown: coming from a gene
 * (shown within one of them, say) it selects them, and so does `exact` (a
 * double-click, which focuses).
 */
const select_clusters = (viz_state, clusters, exact = false) => {
  const toggles = !exact && viz_state.cats.cat === 'cluster';
  update_cat(viz_state.cats, 'cluster');
  (toggles ? update_selected_cats : force_set_selected_cats)(
    viz_state.cats,
    clusters,
    viz_state.obs_store
  );
};

/**
 * Check if a click value represents a cell cluster selection.
 * Supports both legacy format (row_entity === 'cell_cluster') and
 * new format (entity === 'cell' && attr === 'leiden').
 */
export const is_cell_cluster = (clickValue) => {
  if (!clickValue) return false;

  // Legacy format check
  if (clickValue.row_entity === 'cell_cluster') return true;

  // New format check: entity is 'cell' and attr is a clustering attribute
  if (clickValue.entity === 'cell') {
    const clusteringAttrs = ['leiden', 'cluster', 'cell_type', 'cell_cluster'];
    return clusteringAttrs.includes(clickValue.attr);
  }

  return false;
};

/**
 * Check if a click value represents a neighborhood selection.
 */
export const is_neighborhood = (clickValue) => {
  if (!clickValue) return false;

  // Legacy format check
  if (clickValue.col_entity === 'nbhd') return true;

  // New format check
  return clickValue.entity === 'nbhd' || clickValue.entity === 'hextile';
};

/**
 * Check if a click value represents a gene selection.
 */
export const is_gene = (clickValue) => {
  if (!clickValue) return false;

  // New format check
  return clickValue.entity === 'gene';
};

/**
 * Check if a click value represents an individual cell selection.
 * This is when entity is 'cell' and attr is 'name' (not a cluster attribute).
 */
export const is_cell = (clickValue) => {
  if (!clickValue) return false;

  // Check for cell entity with name attribute (individual cells)
  return clickValue.entity === 'cell' && clickValue.attr === 'name';
};

/**
 * Route an Enrich gene click through Landscape's existing Clustergram update
 * path. `focused_gene` is linked entirely in the browser, so this works both
 * with a live Python kernel and in a static widget embed.
 */
export const sync_focused_gene_to_landscape = (model) => {
  const gene = model?.get?.('focused_gene') || '';
  // Clearing the focus (clicking the bold gene in Enrich again) unfocuses the
  // gene Enrich last focused, if no other selection replaced that trigger.
  const last = model?.get?.('update_trigger');
  const name = gene || (last?.focus ? last.value?.name : '');
  if (!name) return false;

  // Reset first so selecting the same gene again still emits a Backbone
  // change event for update_trigger.
  model.set('update_trigger', null);
  model.set('update_trigger', {
    type: 'row_label',
    value: {
      name,
      entity: 'gene',
      attr: 'name',
      row_entity: 'gene',
    },
    // Show or clear the gene rather than toggle it: every view of this model
    // (e.g. a Landscape displayed alone and in a linked layout) handles it.
    ...(gene ? { focus: true } : { unfocus: true }),
  });
  model.save_changes?.();
  return true;
};

/** The category names a Clustergram click names (clusters, genes, ...). */
const clicked_names = (click_type, value) => {
  if (!value) return [];
  switch (click_type) {
    case 'row_label':
    case 'col_label':
      return [value.name];
    case 'row_dendro':
    case 'row_crop':
    case 'col_dendro':
      return value.selected_names || [];
    case 'cat_value':
      return [value.value];
    case 'mat_value':
      return [value.row?.name, value.col?.name];
    default:
      return [];
  }
};

/**
 * Show the attribute a Clustergram click is about. With panels (array)
 * that is the panel whose attribute has the clicked clusters (e.g. 'L3-7' in
 * the panel of 'L3'); otherwise the clusters rather than another per-cell
 * attribute.
 *
 * @returns {number} The panel shown, or -1.
 */
export const show_clicked_attribute = (viz_state, click_type, value) => {
  const index = panel_of_categories(
    viz_state,
    clicked_names(click_type, value)
  );
  if (index >= 0) {
    show_panel_attribute(viz_state, index);
    return index;
  }
  viz_state.show_clusters_attribute?.();
  return -1;
};

export const update_ist_landscape_from_cgm = async (
  deck_ist,
  layers_obj,
  viz_state
) => {
  const raw_click = viz_state.model.get('update_trigger');
  if (!raw_click || typeof raw_click !== 'object') {
    return;
  }

  const click_info = {
    type: raw_click.type || raw_click.click_type,
    value: raw_click.value || raw_click.click_value,
    focus: Boolean(raw_click.focus),
    unfocus: Boolean(raw_click.unfocus),
  };

  const click_type = click_info.type?.replace('-', '_');

  if (!click_type) {
    return;
  }
  // What the click selects, kept with the names it describes for a Yearbook's
  // portraits (panel_selections, in viz/yearbook_panels.js): the category
  // values of its rows or columns (e.g. the consensus neighborhoods of a group
  // of domains) and the sources the Clustergram compares (null: not sent).
  viz_state.cats.clicked_selection = {
    names: clicked_names(click_type, click_info.value).map(String),
    categories: click_info.value?.categories || {},
    sources: click_info.value?.sources ?? null,
  };
  // Clustergram clicks are about its clusters: show the attribute they are
  // categories of (a panel's) or the clusters, not another per-cell attribute.
  show_clicked_attribute(viz_state, click_type, click_info.value);

  let inst_gene;
  let new_cat;

  // add try catch block
  try {
    if (click_type === 'row_label') {
      // Check if this is a neighborhood selection
      if (is_neighborhood(click_info.value)) {
        const new_nbhd = click_info.value.name;
        const prev_selected = viz_state.obs_store.selected_nbhds.get();

        // Toggle: if clicking the same nbhd, deselect it
        const is_same =
          prev_selected.length === 1 && prev_selected[0] === new_nbhd;

        if (is_same) {
          // Deselect - show all nbhds
          viz_state.obs_store.selected_nbhds.set([]);
          viz_state.nbhd?.svg_bar_nbhd?.selectAll('rect').style('opacity', 1.0);
        } else {
          // Select the new nbhd
          viz_state.obs_store.selected_nbhds.set([new_nbhd]);
          viz_state.nbhd?.svg_bar_nbhd
            ?.selectAll('rect')
            .style('opacity', (d) => (d.name === new_nbhd ? 1.0 : 0.2));

          viz_state.nbhd?.svg_bar_nbhd
            ?.selectAll('rect')
            .filter((d) => d.name === new_nbhd)
            .node()
            ?.scrollIntoView({
              behavior: 'smooth',
              block: 'nearest',
              inline: 'nearest',
            });
        }

        viz_state.obs_store.viz_nbhd_layer.set(true);
        set_nbhd_button_color(viz_state, 'blue');

        refresh_layer(viz_state, layers_obj, 'nbhd_layer');
        refresh_layer(viz_state, layers_obj, 'cell_layer');
        refresh_layer(viz_state, layers_obj, 'trx_layer');
      } else if (is_cell_cluster(click_info.value)) {
        // Cell cluster selection
        inst_gene = 'cluster';
        new_cat = click_info.value.name;

        if (viz_state.nbhd_cloud?.is_nbhd_cloud) {
          // neighborhood-cloud's cluster coloring lives in a dedicated pair
          // of layers (nbhd_cloud_shapes_layer / nbhd_cloud_cell_layer),
          // not the generic (inert, for this technology) cell_layer path
          // below -- see select_nbhd_cloud_cluster_from_link.
          await select_nbhd_cloud_cluster_from_link(
            new_cat,
            viz_state,
            layers_obj
          );
        } else {
          // Clear selected cells when switching to cluster mode
          viz_state.obs_store.selected_cells.set([]);

          select_clusters(viz_state, [new_cat], click_info.focus);
          update_selected_genes(viz_state.genes, [], viz_state.obs_store);

          viz_state.obs_store.viz_nbhd_layer.set(false);
          set_nbhd_button_color(viz_state, 'gray');

          refresh_layer(viz_state, layers_obj, 'cell_layer');
        }
      } else {
        // Treat as gene selection
        inst_gene = click_info.value.name;

        if (viz_state.nbhd_cloud?.is_nbhd_cloud) {
          // neighborhood-cloud's gene coloring lives in a dedicated pair of
          // layers (nbhd_cloud_shapes_layer / nbhd_cloud_cell_layer), not
          // the generic per-cell path below -- see
          // select_nbhd_cloud_gene_from_link.
          await select_nbhd_cloud_gene_from_link(
            inst_gene,
            viz_state,
            layers_obj
          );
        } else {
          // An Enrich unfocus clears its gene only where it is still shown.
          if (click_info.unfocus && viz_state.cats.cat !== inst_gene) return;

          // A row click toggles its gene; an Enrich focus always shows it.
          // A gene shown within one cluster (a tile click) is not this
          // selection yet: the row click then shows it in all cells.
          const { selected_cats } = viz_state.cats;
          const within_cluster =
            inst_gene === viz_state.cats.cat &&
            Array.isArray(selected_cats) &&
            selected_cats.length > 0 &&
            !(selected_cats.length === 1 && selected_cats[0] === inst_gene);
          const sets_exactly =
            click_info.focus || click_info.unfocus || within_cluster;
          new_cat =
            click_info.unfocus ||
            (!sets_exactly && inst_gene === viz_state.cats.cat)
              ? 'cluster'
              : inst_gene;

          // Clear highlighted cells immediately (without triggering subscription refresh)
          // This prevents the old gene data from showing during loading
          viz_state.highlighted_cells = new Set();

          update_cat(viz_state.cats, new_cat);
          // A row click toggles; a focus (Enrich, Clerk) sets the gene exactly.
          // Toggling here would clear a gene that's already shown -- the gene
          // search box and gene bars would empty while its colors stayed.
          (sets_exactly ? force_set_selected_genes : update_selected_genes)(
            viz_state.genes,
            click_info.unfocus || new_cat === 'cluster' ? [] : [inst_gene],
            viz_state.obs_store
          );

          // Load gene expression data BEFORE updating selected_cats
          // This ensures cell_exp_array is populated before the cell layer
          // refreshes. Clearing the gene (cluster coloring) needs none.
          if (new_cat !== 'cluster') {
            const applied = await update_cell_exp_array(
              viz_state.cats,
              viz_state.genes,
              viz_state.global_base_url,
              inst_gene,
              viz_state.seg.version,
              viz_state.vector_name_integer,
              viz_state.aws,
              viz_state.row_group_readers?.cbg
            );
            // A newer selection replaced this one while its expression loaded.
            if (!is_current_gene_load(viz_state.cats, applied, new_cat)) return;
          }

          // Avoid waking the selected_cells subscriber when there is no real
          // cell selection to clear. update_selected_cats below performs the
          // one cell-layer rebuild needed for this linked gene selection.
          clear_selected_cells_if_needed(viz_state);

          // Update selected_cats after cell_exp_array has been populated
          // update_selected_cats toggles a repeated selection off; a focus
          // sets it exactly, so handling it again changes nothing.
          (sets_exactly ? force_set_selected_cats : update_selected_cats)(
            viz_state.cats,
            new_cat === 'cluster' ? [] : [inst_gene],
            viz_state.obs_store
          );

          viz_state.obs_store.viz_nbhd_layer.set(false);
          set_nbhd_button_color(viz_state, 'gray');
        }
      }
    } else if (click_type === 'col_label') {
      // Check if this is a neighborhood selection
      if (is_neighborhood(click_info.value)) {
        const new_nbhd = click_info.value.name;
        const prev_selected = viz_state.obs_store.selected_nbhds.get();

        // Toggle: if clicking the same nbhd, deselect it
        const is_same =
          prev_selected.length === 1 && prev_selected[0] === new_nbhd;

        if (is_same) {
          // Deselect - show all nbhds
          viz_state.obs_store.selected_nbhds.set([]);
          viz_state.nbhd?.svg_bar_nbhd?.selectAll('rect').style('opacity', 1.0);
        } else {
          // Select the new nbhd
          viz_state.obs_store.selected_nbhds.set([new_nbhd]);
          viz_state.nbhd?.svg_bar_nbhd
            ?.selectAll('rect')
            .style('opacity', (d) => (d.name === new_nbhd ? 1.0 : 0.2));

          viz_state.nbhd?.svg_bar_nbhd
            ?.selectAll('rect')
            .filter((d) => d.name === new_nbhd)
            .node()
            ?.scrollIntoView({
              behavior: 'smooth',
              block: 'nearest',
              inline: 'nearest',
            });
        }

        viz_state.obs_store.viz_nbhd_layer.set(true);
        set_nbhd_button_color(viz_state, 'blue');

        refresh_layer(viz_state, layers_obj, 'nbhd_layer');
        refresh_layer(viz_state, layers_obj, 'cell_layer');
        refresh_layer(viz_state, layers_obj, 'trx_layer');
      } else if (is_cell(click_info.value)) {
        // Individual cell selection - highlight in landscape (nothing when
        // the cell belongs to another dataset than the one on screen)
        viz_state.obs_store.selected_cells.set(
          dataset_cell_names(viz_state, [click_info.value.name])
        );

        viz_state.obs_store.viz_nbhd_layer.set(false);
        set_nbhd_button_color(viz_state, 'gray');

        refresh_layer(viz_state, layers_obj, 'cell_layer');
      } else {
        inst_gene = 'cluster';
        new_cat = click_info.value.name;

        if (viz_state.nbhd_cloud?.is_nbhd_cloud) {
          await select_nbhd_cloud_cluster_from_link(
            new_cat,
            viz_state,
            layers_obj
          );
        } else {
          // Clear selected cells when switching to cluster mode
          viz_state.obs_store.selected_cells.set([]);

          select_clusters(viz_state, [new_cat], click_info.focus);
          update_selected_genes(viz_state.genes, [], viz_state.obs_store);

          viz_state.obs_store.viz_nbhd_layer.set(false);
          set_nbhd_button_color(viz_state, 'gray');

          refresh_layer(viz_state, layers_obj, 'cell_layer');
          refresh_layer(viz_state, layers_obj, 'nbhd_layer');
          refresh_layer(viz_state, layers_obj, 'trx_layer');
        }
      }
    } else if (click_type === 'col_dendro') {
      const new_cats = click_info.value.selected_names || [];
      const is_unselecting =
        click_info.value.is_unselecting || new_cats.length === 0;

      // Handle unselection - clear all states and return to cluster mode
      if (is_unselecting) {
        viz_state.obs_store.selected_nbhds.set([]);
        viz_state.nbhd?.svg_bar_nbhd?.selectAll('rect').style('opacity', 1.0);
        reset_to_cluster_mode(viz_state, layers_obj);
        refresh_layer(viz_state, layers_obj, 'nbhd_layer');
        return;
      }

      // Check if columns represent neighborhoods
      const col_entity_full =
        click_info.value.col_entity_full || click_info.value;
      if (is_neighborhood(col_entity_full)) {
        viz_state.obs_store.selected_nbhds.set(new_cats);
        viz_state.obs_store.viz_nbhd_layer.set(true);
        set_nbhd_button_color(viz_state, 'blue');
        refresh_layer(viz_state, layers_obj, 'nbhd_layer');

        if (viz_state.obs_store.selected_nbhds.get().length > 0) {
          const selected_nbhds = viz_state.obs_store.selected_nbhds.get();
          viz_state.nbhd.svg_bar_nbhd
            .selectAll('rect')
            .style('opacity', (d) =>
              selected_nbhds.includes(d.name) ? 1.0 : 0.2
            );

          viz_state.nbhd.svg_bar_nbhd
            .selectAll('rect')
            .filter((d) => selected_nbhds.includes(d.name))
            .node()
            ?.scrollIntoView({
              behavior: 'smooth',
              block: 'nearest',
              inline: 'nearest',
            });
        } else {
          viz_state.nbhd.svg_bar_nbhd.selectAll('rect').style('opacity', 1.0);
        }
      } else if (is_cell(col_entity_full)) {
        // Individual cells selected via dendrogram - highlight in landscape
        viz_state.obs_store.selected_cells.set(
          dataset_cell_names(viz_state, new_cats)
        );

        viz_state.obs_store.viz_nbhd_layer.set(false);
        set_nbhd_button_color(viz_state, 'gray');

        refresh_layer(viz_state, layers_obj, 'cell_layer');
      } else if (viz_state.nbhd_cloud?.is_nbhd_cloud) {
        // A dendrogram cut selecting more than one cluster column is a
        // "meta-cluster" -- every cluster in the cut stays selected at once
        // (see select_nbhd_cloud_clusters_from_link).
        await select_nbhd_cloud_clusters_from_link(
          new_cats,
          viz_state,
          layers_obj
        );
      } else {
        // Clear selected cells when switching to cluster mode
        viz_state.obs_store.selected_cells.set([]);

        select_clusters(viz_state, new_cats);
        update_selected_genes(viz_state.genes, [], viz_state.obs_store);

        viz_state.obs_store.viz_nbhd_layer.set(false);
        set_nbhd_button_color(viz_state, 'gray');

        refresh_layer(viz_state, layers_obj, 'cell_layer');
      }
    } else if (click_type === 'row_dendro' || click_type === 'row_crop') {
      // row_crop payloads (crop.js sync_gene_row_crop_selection) carry the
      // same selected_names/row_entity_full shape as row_dendro selections,
      // and an empty-names unselect on crop undo.
      const new_cats = click_info.value.selected_names || [];
      const is_unselecting =
        click_info.value.is_unselecting || new_cats.length === 0;

      // Handle unselection - clear all states and return to cluster mode
      if (is_unselecting) {
        viz_state.obs_store.selected_nbhds.set([]);
        viz_state.nbhd?.svg_bar_nbhd?.selectAll('rect').style('opacity', 1.0);
        reset_to_cluster_mode(viz_state, layers_obj);
        refresh_layer(viz_state, layers_obj, 'trx_layer');
        refresh_layer(viz_state, layers_obj, 'nbhd_layer');
        return;
      }

      // Check if rows represent neighborhoods
      const row_entity_full =
        click_info.value.row_entity_full || click_info.value;
      if (is_neighborhood(row_entity_full)) {
        // Neighborhood selection from row dendrogram
        viz_state.obs_store.selected_nbhds.set(new_cats);
        viz_state.obs_store.viz_nbhd_layer.set(true);
        set_nbhd_button_color(viz_state, 'blue');

        refresh_layer(viz_state, layers_obj, 'nbhd_layer');
        refresh_layer(viz_state, layers_obj, 'cell_layer');

        if (viz_state.nbhd?.svg_bar_nbhd) {
          viz_state.nbhd.svg_bar_nbhd
            .selectAll('rect')
            .style('opacity', (d) => (new_cats.includes(d.name) ? 1.0 : 0.2));
        }
      } else if (is_cell_cluster(row_entity_full)) {
        if (viz_state.nbhd_cloud?.is_nbhd_cloud) {
          // "Meta-cluster" selection -- see the col_dendro branch above.
          await select_nbhd_cloud_clusters_from_link(
            new_cats,
            viz_state,
            layers_obj
          );
          return;
        }
        viz_state.highlighted_cells = new Set();
        viz_state.obs_store.selected_cells.set([]);
        select_clusters(viz_state, new_cats);
        update_selected_genes(viz_state.genes, [], viz_state.obs_store);
        viz_state.obs_store.viz_nbhd_layer.set(false);
        set_nbhd_button_color(viz_state, 'gray');
        refresh_layer(viz_state, layers_obj, 'cell_layer');
        refresh_layer(viz_state, layers_obj, 'trx_layer');
        refresh_layer(viz_state, layers_obj, 'nbhd_layer');
      } else if (is_gene(row_entity_full)) {
        // Gene selection from row dendrogram
        if (viz_state.nbhd_cloud?.is_nbhd_cloud) {
          // Note: Don't use update_selected_genes here as it has toggle
          // behavior that conflicts with Clustergram's own sync.
          viz_state.genes.selected_genes = new_cats;
          viz_state.obs_store.selected_genes.set(new_cats);
          // Only one gene can be selected at a time in neighborhood-cloud
          // (see select_nbhd_cloud_gene_from_link) -- a dendrogram cut
          // selecting more than one gene has no single-gene equivalent.
          if (new_cats.length === 1) {
            await select_nbhd_cloud_gene_from_link(
              new_cats[0],
              viz_state,
              layers_obj
            );
          }
          return;
        }

        // Several genes show their summed expression and every gene's
        // transcripts; select_genes keeps the highest-expressed genes of a
        // large cut. It sets the selection outright (no toggle), so it
        // doesn't fight the Clustergram's own sync.
        viz_state.highlighted_cells = new Set();
        viz_state.obs_store.selected_cells.set([]);
        await select_genes(viz_state, new_cats);

        viz_state.obs_store.viz_nbhd_layer.set(false);
        set_nbhd_button_color(viz_state, 'gray');

        refresh_layer(viz_state, layers_obj, 'cell_layer');
        refresh_layer(viz_state, layers_obj, 'trx_layer');
      }
    } else if (click_type === 'cat_value') {
      // Category bar/tile click - highlight cells in that category
      const {
        axis,
        attr_name: _attr_name,
        value,
        node_names,
      } = click_info.value;
      const { col_entity_full } = click_info.value;

      // If columns are cells and we clicked a category on the column axis
      if (axis === 'col' && is_cell(col_entity_full)) {
        // node_names contains all cells in this category (AnnData obs names)
        viz_state.obs_store.selected_cells.set(
          dataset_cell_names(viz_state, node_names || [])
        );

        viz_state.obs_store.viz_nbhd_layer.set(false);
        set_nbhd_button_color(viz_state, 'gray');

        refresh_layer(viz_state, layers_obj, 'cell_layer');
      } else if (axis === 'col') {
        // Category on columns (e.g., cell clusters)
        // Clear selected cells when switching to cluster mode
        viz_state.obs_store.selected_cells.set([]);

        select_clusters(viz_state, [value]);
        update_selected_genes(viz_state.genes, [], viz_state.obs_store);

        viz_state.obs_store.viz_nbhd_layer.set(false);
        set_nbhd_button_color(viz_state, 'gray');

        refresh_layer(viz_state, layers_obj, 'cell_layer');
      }
    } else if (click_type === 'mat_value') {
      const { row, col, row_entity_full, col_entity_full } = click_info.value;

      // Use the full entity info if available
      const rowEntity = row_entity_full || row;
      const colEntity = col_entity_full || col;

      // Helper to check if two entities match (same entity type and attribute)
      const entitiesMatch = (e1, e2) =>
        e1?.entity === e2?.entity && e1?.attr === e2?.attr;

      // Check if we have a cell cluster + neighborhood combination
      if (is_cell_cluster(rowEntity) && is_neighborhood(colEntity)) {
        const new_nbhds = [col.name];
        viz_state.obs_store.selected_nbhds.set(new_nbhds);
        viz_state.obs_store.viz_nbhd_layer.set(true);
        set_nbhd_button_color(viz_state, 'blue');
        refresh_layer(viz_state, layers_obj, 'nbhd_layer');

        // Also highlight the selected cluster
        select_clusters(viz_state, [row.name]);
        refresh_layer(viz_state, layers_obj, 'cell_layer');

        if (viz_state.obs_store.selected_nbhds.get().length > 0) {
          const selected_nbhds = viz_state.obs_store.selected_nbhds.get();
          viz_state.nbhd.svg_bar_nbhd
            .selectAll('rect')
            .style('opacity', (d) =>
              selected_nbhds.includes(d.name) ? 1.0 : 0.2
            );
        }
      } else if (
        entitiesMatch(rowEntity, colEntity) &&
        is_cell_cluster(rowEntity)
      ) {
        // Same entity:attr on both axes (e.g., cluster-cluster similarity matrix)
        // Highlight BOTH clusters in the Landscape
        viz_state.obs_store.selected_cells.set([]);
        viz_state.obs_store.viz_nbhd_layer.set(false);
        set_nbhd_button_color(viz_state, 'gray');

        // Select both the row and column clusters
        const selected_clusters = [row.name, col.name];
        select_clusters(viz_state, selected_clusters);
        update_selected_genes(viz_state.genes, [], viz_state.obs_store);

        refresh_layer(viz_state, layers_obj, 'cell_layer');
      } else if (is_gene(rowEntity) && is_cell_cluster(colEntity)) {
        // Gene (row) x Cluster (col): Show gene expression filtered to cluster
        const gene_name = row.name;
        const cluster_name = col.name;

        // Clear any previous cell selection
        viz_state.highlighted_cells = new Set();
        viz_state.obs_store.selected_cells.set([]);

        // The same tile clicked again goes back to the default view: no gene
        // and no cluster filter.
        if (is_same_gene_cluster(viz_state.cats, gene_name, cluster_name)) {
          reset_to_cluster_mode(viz_state, layers_obj);
          refresh_layer(viz_state, layers_obj, 'trx_layer');
          return;
        }

        // Set the gene as the category for coloring
        update_cat(viz_state.cats, gene_name);
        update_selected_genes(
          viz_state.genes,
          [gene_name],
          viz_state.obs_store
        );

        // Load gene expression data
        const applied = await update_cell_exp_array(
          viz_state.cats,
          viz_state.genes,
          viz_state.global_base_url,
          gene_name,
          viz_state.seg.version,
          viz_state.vector_name_integer,
          viz_state.aws,
          viz_state.row_group_readers?.cbg
        );
        // A newer selection replaced this one while its expression loaded.
        if (!is_current_gene_load(viz_state.cats, applied, gene_name)) return;

        // Filter to the cells of this cluster (the cell layer reads
        // selected_cats). update_selected_cats alone would let the cluster
        // go whenever it is selected twice running: on every other tile
        // clicked down one cluster's column.
        force_set_selected_cats(
          viz_state.cats,
          [cluster_name],
          viz_state.obs_store
        );

        viz_state.obs_store.viz_nbhd_layer.set(false);
        set_nbhd_button_color(viz_state, 'gray');

        refresh_layer(viz_state, layers_obj, 'cell_layer');
        refresh_layer(viz_state, layers_obj, 'trx_layer');
      } else if (is_cell_cluster(rowEntity) && is_gene(colEntity)) {
        // Cluster (row) x Gene (col): Show gene expression filtered to cluster
        const cluster_name = row.name;
        const gene_name = col.name;

        // Clear any previous cell selection
        viz_state.highlighted_cells = new Set();
        viz_state.obs_store.selected_cells.set([]);

        // The same tile clicked again goes back to the default view: no gene
        // and no cluster filter.
        if (is_same_gene_cluster(viz_state.cats, gene_name, cluster_name)) {
          reset_to_cluster_mode(viz_state, layers_obj);
          refresh_layer(viz_state, layers_obj, 'trx_layer');
          return;
        }

        // Set the gene as the category for coloring
        update_cat(viz_state.cats, gene_name);
        update_selected_genes(
          viz_state.genes,
          [gene_name],
          viz_state.obs_store
        );

        // Load gene expression data
        const applied = await update_cell_exp_array(
          viz_state.cats,
          viz_state.genes,
          viz_state.global_base_url,
          gene_name,
          viz_state.seg.version,
          viz_state.vector_name_integer,
          viz_state.aws,
          viz_state.row_group_readers?.cbg
        );
        // A newer selection replaced this one while its expression loaded.
        if (!is_current_gene_load(viz_state.cats, applied, gene_name)) return;

        // Filter to the cells of this cluster (the cell layer reads
        // selected_cats). update_selected_cats alone would let the cluster
        // go whenever it is selected twice running: on every other tile
        // clicked down one cluster's column.
        force_set_selected_cats(
          viz_state.cats,
          [cluster_name],
          viz_state.obs_store
        );

        viz_state.obs_store.viz_nbhd_layer.set(false);
        set_nbhd_button_color(viz_state, 'gray');

        refresh_layer(viz_state, layers_obj, 'cell_layer');
        refresh_layer(viz_state, layers_obj, 'trx_layer');
      } else if (is_neighborhood(rowEntity) && is_cell_cluster(colEntity)) {
        // Neighborhood (row) x Cluster (col): Highlight nbhd and cluster
        const new_nbhds = [row.name];
        viz_state.obs_store.selected_nbhds.set(new_nbhds);
        viz_state.obs_store.viz_nbhd_layer.set(true);
        set_nbhd_button_color(viz_state, 'blue');
        refresh_layer(viz_state, layers_obj, 'nbhd_layer');

        // Also highlight the selected cluster
        select_clusters(viz_state, [col.name]);
        refresh_layer(viz_state, layers_obj, 'cell_layer');

        if (viz_state.obs_store.selected_nbhds.get().length > 0) {
          const selected_nbhds = viz_state.obs_store.selected_nbhds.get();
          viz_state.nbhd?.svg_bar_nbhd
            ?.selectAll('rect')
            .style('opacity', (d) =>
              selected_nbhds.includes(d.name) ? 1.0 : 0.2
            );
        }
      } else if (
        entitiesMatch(rowEntity, colEntity) &&
        is_neighborhood(rowEntity)
      ) {
        // Same entity:attr on both axes for neighborhoods (nbhd-nbhd matrix)
        // Highlight BOTH neighborhoods in the Landscape
        const selected_nbhds = [row.name, col.name];
        viz_state.obs_store.selected_nbhds.set(selected_nbhds);
        viz_state.obs_store.viz_nbhd_layer.set(true);
        set_nbhd_button_color(viz_state, 'blue');

        refresh_layer(viz_state, layers_obj, 'nbhd_layer');
        refresh_layer(viz_state, layers_obj, 'cell_layer');

        if (viz_state.nbhd?.svg_bar_nbhd) {
          viz_state.nbhd.svg_bar_nbhd
            .selectAll('rect')
            .style('opacity', (d) =>
              selected_nbhds.includes(d.name) ? 1.0 : 0.2
            );
        }
      }
    }
  } catch (error) {
    handleAsyncError(error, {
      context: 'updating IST landscape from CGM',
      logUnexpected: true,
      throwOnAuth: false,
    });
  }
};
