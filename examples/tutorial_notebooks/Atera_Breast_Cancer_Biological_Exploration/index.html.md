> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Atera_Breast_Cancer_Biological_Exploration/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/tutorial_notebooks/Atera_Breast_Cancer_Biological_Exploration.ipynb>.

# Atera breast cancer: biological exploration

A standalone companion to the [Landscape–Clustergram tutorial](https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Atera_Breast_Cancer_Landscape-Clustergram/) and [Neighborhood Exploration tutorial](https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/Atera_Breast_Cancer_Neighborhood_Exploration/).
Each gene-expression matrix below uses a **Celldega Clustergram linked to a Landscape**. No variables or running kernel from another notebook are needed. Run the setup once in the repository's Python environment; it loads cached signatures and cell metadata from `notebooks/analysis/atera_biology/`. If the marker caches are missing, the helper computes them from the local raw counts. The browser fetches tissue imagery and spatial gene-expression data from the public DegaFiles URL, so the Landscapes need an internet connection.

## Biological walkthrough: start with differences between similar cell clusters

This proof-of-concept walkthrough uses the **existing 10x cell-type labels**. It starts with cell-type signatures and asks how those programs might vary across the tissue. It is an exploratory analysis of **one section**, not a clinical classification or a replicated differential-expression study.

**Start with comparisons inside a cell family**, where a signature difference is easier to interpret:

| Compare similar clusters | The clearest difference to inspect | Tutorial question |
|---|---|---|
| High-grade-associated versus low-grade-associated **CAFs** | POSTN/COL1A1/MMP11-rich matrix remodeling versus relatively higher CXCL12 | Do fibroblasts change state with their epithelial neighborhood? |
| Main, mitotic and G1/S **11q13 epithelial cells** | Shared luminal identity, sharply different MKI67/TOP2A expression | Is this a cell-cycle difference rather than a new lineage or clone? |
| **Luminal-like, basal-like and main 11q13 epithelial cells** | Shared epithelial programs, with differences in KRT5/SFRP1/GABRP and several 11q13 genes | Where do these states separate or mix in the tissue? |
| **Dendritic, macrophage and generic myeloid labels** | Antigen-presentation/DC markers versus C1QA/MRC1/CD163, with overlapping signatures | Which broad labels contain finer immune states worth subclustering? |

The sections below provide evidence for these contrasts before proposing additional spatial questions.

A little breast biology helps: *luminal* describes epithelial cells lining the inside of breast ducts; *myoepithelial* cells form a surrounding contractile layer; *stroma* is the supporting tissue, including fibroblasts and blood vessels. *DCIS* means ductal carcinoma in situ. The labels describe multiple epithelial states within this sample, not multiple patients or established clinical subtypes.

The [10x annotation notes](https://www.10xgenomics.com/datasets/atera-wta-ffpe-human-breast-cancer) explain that grade and CAF annotations used spatial context, and the 11q13 label used locus-gene expression. Consequently, agreement with those features is **consistency with the annotations**, not independent validation. In particular, 10x notes uncertainty around the basal-like structured regions: their molecular annotation differed from the histological interpretation.

The numbers below were recomputed from the local raw count matrix on 2026-10-11 using the tutorial's filters: **170,022 cells × 18,028 genes**. Pooled CPM is the sum of a gene's counts in a group divided by all retained-gene counts in that group, multiplied by one million. It weights cells by RNA abundance. Detection is the percentage of cells with at least one count; it depends on RNA depth. Clustergram color is the per-gene z score of log1p pooled CPM across the displayed groups; dot size encodes detection. Compare a gene between groups, not colors between different genes or panels. Separate gene percentages do not establish coexpression in the same cells.

### Using the linked views

Each section has its own Landscape and two Clustergram tabs:

- **Focused gene panel** preserves the selected genes used in the biological interpretation.
- **Ranked markers** starts at the top **10 genes per cell type**. Move **RANK** through 1, 2, 3, 5, 10, 25, 50 and 100 markers per type, where a distinct view exists. The **all** stop contains the focused genes plus the top 100 markers from each displayed type; it does not mean all 18,028 genes. Ranking considers all retained genes, while this bounded display keeps clustering and exploration responsive.
- Click a **gene row** to inspect its spatial expression, a **cell-type column** to highlight that label, or a dendrogram group to explore a group of genes/cell types. Both tabs control the same Landscape within that section. Column names match the published cell labels exactly.

Marker ordering uses **Scanpy `rank_genes_groups(method="t-test")` on cell-level log1p(CP10K) expression**, recomputed separately within each family. Thus epithelial markers compare epithelial-panel labels with one another; stromal and immune panels have their own reference sets. These are exploratory ranking scores from one section; cell-level p-values do not establish patient-level significance. The focused tab is still useful for genes that are biologically relevant but not highly ranked.

**Spatial scope:** the first comparisons use cell-type labels and circular neighborhoods. Sections 5 and 6 then reproduce the companion notebook's actual hextile niches and alpha-shape footprints and measure expression within one CAF label. These downstream summaries are descriptive comparisons, not replicated differential-expression tests.

### 1. Which epithelial programs recapitulate known breast biology?

**Tentative finding:** luminal differentiation and proliferation are distinct axes of variation.

| Question | Observation in these data | Interpretation / next query |
|---|---|---|
| Do high-grade cells retain luminal features? | In the main 11q13 group, FOXA1 is detected in **95%**, GATA3 in **96%**, ESR1 in **70%**, and GREB1 in **61%**. Luminal-like amorphous cells share these genes. | A luminal/estrogen-associated expression program. Explore ESR1, GREB1 and TFF1 together; RNA alone does not assign clinical ER status. |
| Are the cycling labels biologically distinct? | MKI67 detection is **83%** in mitotic cells and **75%** in G1/S, versus **10%** in the main 11q13 group. TOP2A shows the same broad contrast. | A clear proliferative state. The two cycling groups total **4,836 cells**, about **7%** of the three 11q13 labels. Their overlapping signatures warrant checking exact phase assignments. |
| How different is the basal-like state? | KRT5 detection is **45%**, versus **7%** in main 11q13 cells, with SFRP1/GABRP expression; KRT14 is detected in only **5%**. | A basal-associated program, not evidence that every cell is a canonical basal cancer subtype. Compare with TP63/TAGLN-positive myoepithelial cells. |
| Is the small apocrine population coherent? | Among **403** apocrine cells, PIP is detected in **64%**, FASN in **88%**, and AR in **49%**. | A useful small-population example. These genes do not by themselves establish an apocrine carcinoma diagnosis. |

The normal breast atlas provides context for luminal and myoepithelial identities and their heterogeneity ([Kumar et al., 2023](https://pmc.ncbi.nlm.nih.gov/articles/PMC11443819/)). In the linked view below, click these genes individually and inspect their tissue locations rather than relying only on the group average.

```python
"""Setup cell embedded in the standalone biological exploration notebook."""
from pathlib import Path
import sys

import anndata as ad
import celldega as dega
import ipywidgets as widgets
import numpy as np
import pandas as pd
import scanpy as sc

# Run from either the repository root or the notebook's own directory.
working_dir = Path.cwd().resolve()
project_root = next(
    (p for p in (working_dir, *working_dir.parents)
     if (p / "pyproject.toml").is_file() and (p / "notebooks").is_dir()),
    None,
)
if project_root is None:
    raise FileNotFoundError("Run this notebook from within the Celldega checkout.")
analysis_dir = project_root / "notebooks/analysis/atera_biology"
if str(analysis_dir) not in sys.path:
    sys.path.insert(0, str(analysis_dir))
from plot_signatures import PANELS
from prepare_family_markers import prepare_family_markers

# First run computes Scanpy ranks from cell-level counts; later runs load caches.
# Each family is compared only with the other labels included in that family.
marker_paths = prepare_family_markers(project_root, recompute=False)
signatures = {family: ad.read_h5ad(path) for family, path in marker_paths.items()}

# Landscape needs cell attributes, not a second copy of the expression matrix.
cell_obs = pd.read_csv(
    analysis_dir / "cell_observations.csv",
    usecols=["cell_id", "cell_type", "color"], index_col="cell_id",
)
cell_obs["cell_type"] = pd.Categorical(cell_obs["cell_type"])
palette = cell_obs.groupby("cell_type", observed=True)["color"].agg(lambda c: c.mode().iloc[0])
landscape_cells = ad.AnnData(obs=cell_obs)
landscape_cells.uns["cell_type_colors"] = palette.loc[
    cell_obs["cell_type"].cat.categories
].tolist()
base_url = (
    "https://raw.githubusercontent.com/cornhundred/"
    "DegaFiles_WTA_Preview_FFPE_Breast_Cancer_outs/main"
)
transform_path = project_root / (
    "notebooks/data/landscape_files/WTA_Preview_FFPE_Breast_Cancer_outs/"
    "micron_to_image_transform.csv"
)
transform = np.loadtxt(transform_path)

MARKER_LEVELS = [1, 2, 3, 5, 10, 25, 50, 100]
MARKERS_PER_GROUP = 100  # Broader display pool; ranking still considers all genes.
explorers = {}


def make_signature_matrix(signature, family, mode):
    """Use the same signatures and detection fractions in both tabs."""
    marker_table = sc.get.rank_genes_groups_df(signature, group=None)
    marker_table["group"] = marker_table["group"].astype(str)
    marker_table["rank"] = marker_table.groupby("group", observed=True).cumcount()
    curated = [gene for gene in PANELS[family]["genes"] if gene in signature.var_names]
    if mode == "focused":
        genes = curated
    else:
        top = marker_table.loc[marker_table["rank"] < MARKERS_PER_GROUP, "names"]
        genes = list(dict.fromkeys([*curated, *top]))
    view_signature = signature[:, genes].copy()

    # Gene categories describe the strongest ranking score within this family.
    best = (marker_table.sort_values("scores", ascending=False)
            .drop_duplicates("names").set_index("names")["group"])
    view_signature.var["cell_type_marker"] = best.reindex(genes).fillna("Unassigned").to_numpy()
    matrix = dega.clust.Matrix(
        view_signature,
        row_entity={"entity": "gene", "attr": "name"},
        col_entity={"entity": "cell", "attr": "cell_type"},
        row_attr=["cell_type_marker"], col_attr=["cell_type"],
        global_colors=palette.to_dict(), name=f"biology_{family}_{mode}",
    )
    matrix.set_size_matrix(pd.DataFrame(
        view_signature.layers["fraction_expressing"].T,
        index=view_signature.var_names, columns=view_signature.obs_names,
    ))
    matrix.norm("row", by="zscore")
    if mode == "ranked":
        matrix.cluster(view="rank_genes_groups", levels=MARKER_LEVELS)
    else:
        matrix.cluster()
    return matrix


def linked_signature_explorer(family):
    """One Landscape per family, with focused and ranked Clustergram tabs."""
    signature = signatures[family]
    matrices = {mode: make_signature_matrix(signature, family, mode)
                for mode in ("focused", "ranked")}
    clustergrams = {}
    for mode, matrix in matrices.items():
        # rank_dim is the marker-count level, not the slider stop's index.
        # Zero means the full display pool.
        start = 10 if mode == "ranked" else 0
        clustergrams[mode] = dega.viz.Clustergram(
            matrix=matrix, name=f"biology_{family}_{mode}_clustergram",
            viz_mode="dotplot", rank_dim=start, width=480, height=480,
            row_label_scale=0.8, col_label_scale=0.4,
        )
    landscape = dega.viz.Landscape(
        name=f"biology_{family}_landscape", technology="Xenium",
        base_url=base_url, transform=transform, adata=landscape_cells,
        cell_attr=["cell_type"], cluster_attr="cell_type",
        use_adata_3d_centroids=False, height=700,
    )
    # Celldega establishes the focused Clustergram's browser-native selection link.
    linked = dega.viz.spatial_clustergram(
        landscape, clustergrams["focused"], width="600px", height="720px",
    )
    # The second tab sends the same typed selection messages to the same Landscape.
    ranked_link = widgets.jslink(
        (clustergrams["ranked"], "click_info"), (landscape, "update_trigger"),
    )
    clustergrams["ranked"].layout = widgets.Layout(width="600px")
    tabs = widgets.Tab(children=[clustergrams["focused"], clustergrams["ranked"]])
    tabs.set_title(0, "Focused gene panel")
    tabs.set_title(1, "Ranked markers")
    tabs.layout = widgets.Layout(width="600px")
    linked.children = (landscape, tabs)
    explorers[family] = {
        "landscape": landscape, "clustergrams": clustergrams,
        "matrices": matrices, "ranked_link": ranked_link, "tabs": tabs, "view": linked,
    }
    print(f"{family}: {signature.n_obs} labels; "
          f"{matrices['focused'].data.shape[0]} focused genes; "
          f"{matrices['ranked'].data.shape[0]} genes in the broader display pool.")
    return linked


def neighborhood_outputs():
    directory = analysis_dir / "neighborhood_followup"
    if not (directory / "methods.json").is_file():
        from analyze_neighborhoods import run
        run()
    return directory


def caf_niche_explorer():
    """Gene expression in one CAF label, linked to the actual hextile niches."""
    import geopandas as gpd
    directory = neighborhood_outputs()
    signature = ad.read_h5ad(directory / "caf_by_niche.h5ad")
    genes = ["COL1A1", "COL3A1", "POSTN", "MMP11", "FAP", "CCN2", "SERPINE1", "CXCL12"]
    signature = signature[:, genes].copy()
    # GeoJSON readers may assume geographic coordinates; these are tissue microns.
    polygons = gpd.read_file(directory / "hextile_niches.geojson").set_crs(None, allow_override=True)
    niches = dega.nbhd.NeighborhoodCollection(gdf=polygons, nbhd_type="hextile_niche")
    colors = polygons.drop_duplicates("cat").set_index("cat")["color"].to_dict()
    matrix = dega.clust.Matrix(
        signature, row_entity="gene", col_entity={"entity": "nbhd", "attr": "cat"},
        col_attr=["niche"], global_colors=colors, name="biology_caf_hextile_expression",
    )
    matrix.set_size_matrix(pd.DataFrame(
        signature.layers["fraction_expressing"].T,
        index=signature.var_names, columns=signature.obs_names,
    ))
    matrix.norm("row", by="zscore")
    matrix.cluster()
    clustergram = dega.viz.Clustergram(
        matrix=matrix, viz_mode="dotplot", width=480, height=480,
        name="biology_caf_hextile_clustergram", col_label_scale=0.4,
    )
    landscape = dega.viz.Landscape(
        name="biology_caf_hextile_landscape", base_url=base_url,
        technology="Xenium", transform=transform, adata=landscape_cells,
        cell_attr=["cell_type"], cluster_attr="cell_type", use_adata_3d_centroids=False,
        nbhd=niches, landscape_state="nbhd",
    )
    linked = dega.viz.spatial_clustergram(landscape, clustergram, height="720px")
    explorers["caf_niche"] = {"landscape": landscape, "clustergram": clustergram,
                                "matrix": matrix, "view": linked}
    return linked


def alpha_overlap_explorer():
    """Area coverage between footprints; a heatmap, because this is not expression."""
    import geopandas as gpd
    directory = neighborhood_outputs()
    polygons = gpd.read_file(directory / "cell_type_alpha_shapes.geojson").set_crs(None, allow_override=True)
    neighborhoods = dega.nbhd.NeighborhoodCollection(gdf=polygons, nbhd_type="cell_type_alpha_shape")
    coverage = pd.read_csv(directory / "alpha_column_area_coverage.csv", index_col=0)
    meta = pd.DataFrame({"cell_type": coverage.index}, index=coverage.index)
    matrix = dega.clust.Matrix(
        coverage, meta_row=meta, meta_col=meta, row_attr=["cell_type"], col_attr=["cell_type"],
        row_entity="nbhd", col_entity="nbhd", global_colors=palette.to_dict(),
        name="biology_alpha_unique_area_coverage",
    )
    matrix.cluster()
    clustergram = dega.viz.Clustergram(
        matrix=matrix, viz_mode="heatmap", width=480, height=480,
        name="biology_alpha_coverage_clustergram", row_label_scale=0.4, col_label_scale=0.4,
    )
    landscape = dega.viz.Landscape(
        name="biology_alpha_coverage_landscape", base_url=base_url,
        technology="Xenium", transform=transform, adata=landscape_cells,
        cell_attr=["cell_type"], cluster_attr="cell_type", use_adata_3d_centroids=False,
        nbhd=neighborhoods, landscape_state="nbhd",
    )
    linked = dega.viz.spatial_clustergram(landscape, clustergram, height="720px")
    explorers["alpha_overlap"] = {"landscape": landscape, "clustergram": clustergram,
                                   "matrix": matrix, "view": linked}
    return linked
```

```python
epithelial_view = linked_signature_explorer("epithelial")
```

```python
epithelial_view
```

### 2. Do expression territories suggest different cancer clones?

**Tentative finding:** the supplied 11q13 labels have elevated expression of several locus genes. For example, CCND1 is **7,862 pooled CPM** in the main 11q13 group versus **1,292** in luminal-like amorphous cells; CTTN is **665 versus 259 CPM**, and FGF19 **39 versus 4 CPM**. But basal-like cells also express substantial CCND1 (**5,002 CPM**) and ANO1. A single marker cannot define a clone.

**Tutorial question:** do joint CCND1/CTTN/FGF19/MYEOV expression territories match the paper's CNV assignments, and do their surrounding immune or fibroblast programs differ? Keep cell-cycle state separate from clonal identity.

The [Wu et al. Atera preprint, August 2026](https://www.biorxiv.org/content/10.64898/2026.08.03.741871v2) analyzes this public dataset and reports expression-inferred CNVs with whole-genome validation from **16 microdissected tumor regions**. Those are external results; this walkthrough does not reproduce the CNV analysis or assign its clone IDs. The paper is a preprint. See the public-results availability note below.

### 3. Do CAFs near different epithelial regions express different programs?

CAFs are cancer-associated fibroblasts. Their matrix and chemokine expression makes this a particularly useful tutorial example.

**Tentative finding from the supplied labels:** high-grade-associated CAFs are enriched for an **extracellular-matrix remodeling program**, whereas low-grade-associated CAFs are relatively **CXCL12-rich**.

| Gene / program | High-grade-associated CAFs | Low-grade-associated CAFs |
|---|---:|---:|
| POSTN (matrix remodeling) | **9,070 CPM; 67% detected** | **375 CPM; 13% detected** |
| COL1A1 (collagen) | **927 CPM; 55%** | **106 CPM; 10%** |
| MMP11 (matrix remodeling) | **451 CPM; 29%** | **13 CPM; 1%** |
| CXCL12 (chemokine) | **1,110 CPM; 49%** | **2,975 CPM; 79%** |
| SERPINE1 (candidate response gene) | **250 CPM; 21%** | **33 CPM; 3%** |

POSTN differs about **24-fold in pooled CPM**. This is a descriptive contrast between annotations, not a replicated differential-expression effect. The shared matrix-remodeling pattern, together with SERPINE1/CCN2 expression, motivates a **TGF-β-response hypothesis**; it does not demonstrate active TGF-β signaling. Related inflammatory/chemokine-rich and matrix-producing CAF states have been described in breast cancer ([Wu et al., 2021](https://pmc.ncbi.nlm.nih.gov/articles/PMC9044823/)). These supplied labels should not be forced into a binary CAF taxonomy.

**Useful tutorial question:** within the *same* CAF label, does a coherent matrix or TGF-β-response gene set rise near high-grade epithelium, at a tumor border, or in a particular hextile niche? Separately, CAF CXCL12 and T-cell CXCR4 (detected in **48%** of T cells) suggest a possible chemokine interaction to investigate spatially. Ligand and receptor RNA are candidate ingredients, not evidence that communication occurred.

```python
stroma_view = linked_signature_explorer("stroma")
```

```python
stroma_view
```

#### A small spatial example within one CAF label

To go beyond comparing spatially named annotations, we compared **only cells labeled “CAFs, Low Grade DCIS Associated”**. A CAF's epithelial neighborhood was classified using cells within **75 µm**: at least five epithelial neighbors, with at least **70%** from the three high-grade groups or from the luminal-like group. Basal-like cells contribute to the denominator. These are radius-based neighborhoods, separate from the eight hextile niches.

| Within the same CAF label | Near high-grade-dominated epithelium | Near luminal-dominated epithelium |
|---|---:|---:|
| Number of CAFs | **2,729** | **5,341** |
| POSTN detected | **14.3%** | **7.5%** |
| FAP detected | **22.4%** | **11.6%** |
| COL3A1 detected | **56.1%** | **47.9%** |
| CCN2 detected | **68.9%** | **55.4%** |
| ECM expression summary | **0.666** | **0.391** |

The ECM summary is the arithmetic mean of cell-wise log1p(CP10K) for **COL1A1, COL3A1, POSTN, MMP11 and FAP**. It is a small illustrative panel, not a validated or background-controlled pathway score. The same direction persists with **50 and 100 µm** neighborhoods. CXCL12 is comparatively similar between neighborhoods, and SERPINE1 detection is low.

**Tentative finding:** CAFs close to high-grade epithelium have a stronger matrix-remodeling program even within one supplied CAF label. This is a useful starting point for asking whether the local environment is associated with fibroblast state. It does **not yet establish TGF-β activation or a causal tumor effect**: RNA depth differs (median **914 versus 1,152** counts), and regional architecture or finer CAF states could explain part of the contrast. The natural next step is depth-aware, within-CAF-state comparison across several spatial regions, using a documented response gene set.

Reproduce this example with `notebooks/analysis/atera_biology/caf_neighborhood_example.py` after the expression summary script. Per-gene means, detection percentages, region-membership labels and radius sensitivity are saved in its `spatial/` output directory.

### 4. Are there different immune states or different kinds of immune aggregates?

**Tentative finding:** several recognizable immune programs are compressed into broad labels, making this a good subclustering example.

- **T lymphocytes:** TCF7 is detected in **27%**, GZMK in **36%**, CD8A in **23%**, and FOXP3 in **6%**. These group-level observations suggest heterogeneity; they do not identify mutually exclusive subsets or establish T-cell exhaustion.
- **Macrophages:** C1QA (**68%**), MRC1 (**61%**) and CD163 (**56%**) support a macrophage program. Avoid translating these directly into an M1/M2 classification.
- **Dendritic label:** CD74 (**70%**), CD1C (**26%**) and FCER1A (**29%**) support antigen-presentation/DC-like biology, but C1QA (**49%**) and SPP1 (**12%**) suggest examining finer myeloid states. SPP1 is stronger here than in the supplied macrophage label (**4% detected**); the annotations are too coarse to assign this to a single mechanism.
- **Plasma cells:** MZB1 (**89%**) and JCHAIN (**68%**) provide a clear antibody-secreting-cell signature. The **“Plasma & Mast Cell Mixture”** label also contains TRAC (**36%**) and CD3E (**21%**), making it a priority for reannotation or subclustering.

**Spatial context already visible in the metadata:** two illustrative 150 µm-radius regions centered at **(3700, 3850)** and **(8850, 3000) µm** contain **77%** and **70%** immune-labeled cells, versus **11%** across the section. Their T-cell/DC counts are **594/77** and **259/86**, respectively. Coordinates use the original micron centroid system. These regions were selected for immune enrichment; their percentages are descriptive, not significance tests. The mixed plasma/mast label is excluded from this conservative immune numerator.

**Tutorial question:** are these aggregates dominated by the same T-cell states, and are CCL19/CCL21/CXCL13, antigen presentation, or regulatory programs different? Show B-cell/T-cell organization before calling an aggregate a tertiary lymphoid structure (TLS). Dense T cells and plasma cells alone are insufficient; mature breast TLS have organized B-cell follicles and other architectural features ([Figenschau et al., 2015](https://pubmed.ncbi.nlm.nih.gov/25884667/)). No TLS classification is made here.

```python
immune_view = linked_signature_explorer("immune")
```

```python
immune_view
```

### 5. Do CAF programs differ across the actual hextile niches?

This follow-up reproduces the neighborhood notebook's **9,640 retained 75 µm hextiles and eight composition niches**, using the same transformed cell centroids, square-root proportions, Euclidean distance and Ward clustering. These tiles contain **160,347 of 170,022 cells**. Cells in tiles with fewer than five cells are excluded from these comparisons.

**Tentative finding:** within the same **“CAFs, Low Grade DCIS Associated”** label, the T-cell-rich niche has stronger matrix-remodeling expression than the fibroblast-rich niche.

| Within this CAF label | T cell–rich immune (N7) | Fibroblast-rich stroma (N6) |
|---|---:|---:|
| CAF cells | **939** | **5,514** |
| Tiles containing these CAFs | **388** | **1,216** |
| Median expression counts per CAF | **1,138** | **1,072** |
| FAP detected | **31.6%** | **16.4%** |
| POSTN detected | **22.0%** | **13.9%** |
| COL1A1 detected | **19.9%** | **9.4%** |
| Mean five-gene ECM expression | **0.761** | **0.452** |
| Equal-weight mean of qualifying tile means | **0.697** | **0.451** |

The ECM panel is COL1A1/COL3A1/POSTN/MMP11/FAP, measured as mean log1p(CP10K). The equal-tile comparison retains tiles with at least three CAFs (**150 versus 1,040 tiles**); it is a sensitivity check with a different included set, not a statistical test. Nearby tiles are spatially dependent. This is compatible with CAF-state differences in immune-rich environments, but does not determine whether immune cells cause the change. TGF-β activation is still unproven.

**Explore below:** columns highlight every hextile of that niche. Color and dot size summarize only this CAF label, while clicking a gene displays its tissue-wide expression in the Landscape. A bright region in the gene overlay may include expression from other cell types—inspect the CAF labels as well. The eight displayed genes are a curated panel, not ranked niche differential-expression results.

As a second question, T cells in N7 show more TCF7 detection (**32.7%**) than those in the high-grade/stroma niche N3 (**20.2%**). This could reflect different T-cell subtype proportions; compare matched T-cell states before claiming altered expression within a state.

```python
caf_niche_view = caf_niche_explorer()
```

```python
caf_niche_view
```

### 6. What do alpha-shape overlap and borders add?

The same **75 µm inverse-alpha scale** yields **18 nonempty cell-type footprints**. This view changes the overlap denominator to make each number interpretable: a matrix entry is **intersection area divided by the unique area of its column footprint**. Diagonal values are one; columns need not sum to one. This differs from the original notebook's share of summed intersection areas. Neither quantity measures direct cell contact.

Several relationships are useful teaching examples:

- **Myoepithelial architecture:** the myoepithelial footprint covers **66.3%** of the luminal-like footprint but **7.9%** of the main high-grade footprint. This is a spatial-architecture observation, not evidence of invasion or a prediction of progression.
- **Immune mixing:** **55.7%** of the dendritic footprint overlaps the T-cell footprint; the reverse coverage is **40.7%**. The asymmetry reflects different footprint areas. This suggests where to inspect candidate T-cell/APC neighborhoods, not proven antigen presentation or TLS.
- **CAF localization:** **57.3%** of the high-grade-associated CAF footprint lies within the main high-grade epithelial footprint, versus less than **0.1%** within the luminal-like footprint. Because CAF labels used spatial context, this is an annotation-consistency example.

Click a matrix tile to inspect the corresponding pair of footprints. The overlap matrix uses a **heatmap**, since these values are areas rather than gene-expression detection fractions.

**Tentative border finding:** restricting again to the low-grade-associated CAF label and cells *outside* each epithelial footprint gives:

| Distance outside footprint | Near main high-grade footprint: CAF n / ECM mean | Near luminal-like footprint: CAF n / ECM mean |
|---|---:|---:|
| 0–25 µm | **663 / 0.679** | **1,477 / 0.389** |
| 25–75 µm | **2,314 / 0.596** | **2,097 / 0.366** |
| 75–150 µm | **3,236 / 0.516** | **1,825 / 0.405** |

The ECM panel is higher nearer the high-grade footprint, with no comparable monotonic pattern around the luminal-like footprint. These are different spatial cell sets, not trajectories of individual cells. Median counts also differ between targets, and the same CAF can contribute to both target comparisons. Footprint smoothing, alpha scale, density and finer CAF states can change the result. It complements the earlier circular-neighborhood example without providing independent replication.

Reproduce these downstream tables and geometry with `.venv/bin/python notebooks/analysis/atera_biology/analyze_neighborhoods.py`. The outputs, including cell-to-hextile membership and per-tile expression summaries, are in `notebooks/analysis/atera_biology/neighborhood_followup/`.

```python
alpha_overlap_view = alpha_overlap_explorer()
```

```python
alpha_overlap_view
```

### 7. Turn the overview into a small menu of spatial questions

| Tutorial question | Comparison to demonstrate | What to measure / control |
|---|---|---|
| **Does neighborhood influence CAF state?** | Same CAF label near high-grade versus luminal-like epithelial neighborhoods; or CAFs in different 75 µm hextile niches. | POSTN/COL1A1/COL3A1/MMP11/FAP and a documented TGF-β-response module; CXCL12 separately. Match RNA depth and examine continuous distance as well as bins. |
| **Are tumor-associated T cells different?** | The same T-cell subcluster inside, at the border of, and outside an epithelial footprint. | GZMK, cytotoxic, TCF7/IL7R, regulatory and interferon-response programs. Compare state proportions separately from expression changes within a state. |
| **Do immune aggregates differ from each other?** | T cells or antigen-presenting cells in aggregate R1 versus R2 and other aggregates. | Antigen presentation, CXCL13/CCL19/CCL21 and cell-state composition; require several regions rather than two handpicked circles for a broader claim. |
| **Does vessel proximity organize gene expression?** | Within one epithelial or immune state, plot gene-set scores versus distance to endothelial cells or a vessel boundary. | Test hypoxia/stress, proliferation and chemotaxis programs. Endothelial PECAM1/VWF/KDR gives a starting map; distance is not a measurement of perfusion. Check endothelial/pericyte admixture. |
| **Does clone identity organize the microenvironment?** | Once available, match the paper's per-cell clone IDs to cell barcodes and compare neighboring CAF/immune states. | Separate clone from cell-cycle state, region, RNA depth and cell density. Expression labels are not substitute clone assignments. |

For a proof of concept, one or two of these comparisons are enough. Define the spatial comparison before inspecting its gene results; report cell and region counts, effect sizes and spatial maps. Cells from one section are not independent patients. Any later statistical analysis needs spatial dependence and region-level replication addressed; neighboring tiles are not independent biological replicates.

The neighborhood notebook's **alpha-shape overlap is overlap of smoothed footprints**, not direct cell contact or ligand–receptor interaction. Its column-normalized overlap is a share of summed intersection areas, not a unique area-coverage fraction. Use it to choose questions and inspect borders, then measure proximity or within-cell-type expression explicitly.

### Reading the figures without overinterpreting them

The **CXCL14+ fibroblast** label has only **172 median transcripts per cell**, versus **1,094** in low-grade-associated CAFs. CXCL14 itself is detected in **6%** of the named group and **39%** of high-grade-associated CAFs. This makes a useful teaching point: a label is not a guarantee that every cell expresses its naming marker, and low detection can reflect depth. The generic **Myeloid Cells** group has an unusual top-gene profile and deserves QC before a detailed functional story.

A pathway should be supported by several coherent downstream genes within the relevant cell type. FGF19 or TGFB1 expression alone, for example, does not show pathway activation. Similarly, coarse cell-type averages can conceal a localized hypoxic region; absence of a prominent average signature does not rule it out. Enrichment of cell-type markers often describes identity rather than a newly activated pathway.

The interactive views can be regenerated by running this notebook's setup and display cells. `prepare_family_markers.py` caches cell-level Scanpy ranks and the full-data expression/detection signatures in `notebooks/analysis/atera_biology/marker_cache/`; each family is ranked against its own included labels. The original raw-count summaries, selected-gene counts, spatial outputs and static figure exports remain in `notebooks/analysis/atera_biology/`. To rebuild the base summaries, run `.venv/bin/python notebooks/analysis/atera_biology/expression_analysis.py` from the repository root using the local raw counts and downloaded `cell_groups.csv`. Raw counts remain in `notebooks/data/`; the analysis scripts do not modify labels or raw data. Saved widget state must be refreshed after rerunning the notebook for interactive views to appear in a static export.

### Access to the paper's results

Checked **2026-10-11**. The [public analysis repository](https://github.com/shaochwu/atera_project) provides figure scripts. The inspected tree, branch and release listings did not contain the per-cell clone/state annotations or processed CNV files required by those scripts, including `infercnv_atera.h5ad`, `cell_metadata.rds` and `atera_w_niche_assignment.rds`. The linked supplementary workbook contains an antibody panel.

The **raw WGS data are public** in [BioProject PRJNA1509685](https://www.ncbi.nlm.nih.gov/bioproject/PRJNA1509685): 16 released runs, SRR40081004–SRR40081019. Run metadata, download-link inventories, selected figure scripts, the supplement and an access manifest have been saved locally under `notebooks/analysis/atera_biology/paper_results/`; the large sequencing files were not downloaded. Convenient per-cell processed results were **not located in the inspected public sources**, which is not proof that they are unavailable elsewhere. The cell-type-based tutorial can proceed without them.
