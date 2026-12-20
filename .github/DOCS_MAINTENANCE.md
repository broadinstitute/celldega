# Documentation maintenance and manual work

Audit date: 2026-11-03. This is a maintainer checklist, outside the published docs.

The review inspected notebook source, execution counts, saved outputs, widget
state, embedded JavaScript versions, navigation, and the public directory
metadata of [Celldega Supporting Data](https://huggingface.co/datasets/broadinstitute/Celldega_Supporting_Data/tree/main).
It did not rerun the full analyses, download large datasets, validate every Zarr
chunk, or test every widget in a browser. A saved execution count is evidence of
an earlier run, not proof that the current source runs on 0.28.0.

Follow-up validation of the restored Broad–Allen pair ran the preprocessing,
alignment, export, and visualization code against a small synthetic dataset.
The built documentation was also checked with the full hosted cell stack:
the 3D gallery rendered, and the notebook supported orbiting and Clustergram
gene selection. The full scientific analysis was not rerun. The notebook's
2D image view still logs requests for tiles outside the image boundary.

The follow-up [CellCloud storage comparison](CELLCLOUD_STORAGE.md) documents
the new compact Parquet and AnnData Zarr exports. Both have been generated, uploaded under new versioned paths, and verified
against the complete stack. The gallery defaults to compact Parquet and offers
a source picker; the notebook uses the hosted Zarr. Merging the
[data-repository PR #1](https://github.com/broadinstitute/celldega_xenium_E15.5_cell_cloud/pull/1)
and publishing the matching JavaScript release remain follow-ups.

There are 33 notebook files under `docs/examples/` in this checkout: 16 listed,
4 unlisted, 11 excluded, and 2 built without a navigation entry. Another 45
tracked development notebooks were inventoried, excluding historical archives.
One of the two non-navigation notebooks, Atera biological exploration, is an
untracked local draft. The two Broad–Allen mouse-brain notebooks have been
restored from the published documentation, retaining their saved outputs.
Development notebooks should be promoted selectively, rather than all rerun.

## Update, 2026-12-17: examples grouped by what they show

The Example Notebooks page and its navigation no longer separate tutorials from
brief notebooks. The groups are, in order: Spatial transcriptomics, Spatial
cohorts, 3D spatial transcriptomics, Neighborhoods and niches, Single-cell,
Multi-omics, Cell sets, Clerk, Your own data. The page starts with a list of
the groups, each with a few words on what its notebooks show
(`.example-topics`): keep it in step with the sections. A short notebook is an
example of one method or widget, and sits with the group it belongs to. The files have not moved: `tutorial_notebooks/` and
`brief_notebooks/` are only folders now, kept so published addresses and the
links to them from other pages keep working. This section supersedes the
"Tutorials" and "Brief notebooks" wording further down.

To list a notebook: add it to its group in the `nav` of `mkdocs.yaml`, add its
card (title, one line, image) to the same group on `docs/examples/index.md`,
add it to `CARDS` in `scripts/docs_screenshots/example_cards.py` and capture
its image, and allowlist the file in `.gitignore`. `llms.txt` takes its
sections from the nav groups and each notebook's description from its card.

Changes with the regrouping:

- **Xenium colorectal cancer cohort hexagonal niches** (new, listed under
  Spatial cohorts; executed on 0.30.0). It reads the same cohort AnnData as the
  cohort tutorial, from Hugging Face (see below). It names
  the shared clusters with cell types from marker genes (`MARKERS`), counts the
  cell types in each hexagon, and names its nine niches by hand (`NICHES`, by
  number): after any change that moves the k-means numbering, read its table of
  niches again and rename. On 0.30.0 its cohort view links the niches only: a
  group landscape follows one cell attribute, so a click on a cell type hides
  the cells until a niche is clicked (the notebook says so). The view of one
  section links both. A second bug shows there: with `cell_type` chosen in the
  CELL menu, zooming in on a section other than the one in focus puts the
  cells back on `niche`. Both are logged for 0.30.1 in
  `src/celldega/viz/ROADMAP.md`. Once a release fixes them, re-execute the
  notebook with it and remove the paragraph on the limitation under "The niches
  across the cohort".
- **CST lung cancer PTM** is listed, under Multi-omics, and was re-executed on
  0.30.0 (20 of 20 cells, five views).
- **Flex CITE-seq PBMC** is listed again, under Multi-omics, as it was saved
  (its widgets load the 0.27.0 front end). It was not re-executed: in today's
  clean environment Leiden gives other clusters than the saved run (the IFN
  monocytes join the CD14 monocytes and the NK cells split differently, besides
  new numbers), so its hand-written `CELL_TYPES` and `B_SUBTYPES` mislabel the
  cells. The notebook now warns of this. To re-execute it, either host the
  saved run's cluster labels with its data and read them (they are in the
  notebook's saved widget state, `meta_cell_parquet`), or revise the labels and
  text on the new clusters, which also changes the CITE-seq gallery page's 20
  cell types. One label to correct then: cluster 17, "Monocyte + platelet", is
  monocyte + T cell doublets (CD3E in 81% of its cells, the most transcripts of
  any cluster, and no more CD41 or CD61 than other monocytes).
- **MuData 0.3 and 0.4.** MuData 0.4 needs Python 3.12 and has no
  `mudata.set_options`; Python 3.11 still installs 0.3. A notebook that sets
  `pull_on_update` uses `mudata.settings` when it exists and `set_options`
  otherwise (both multi-omics notebooks do).
- **The three Atera kidney Yearbook reviews** are cards of Spatial
  transcriptomics: the ectopic expression review second, so the first row shows
  a Yearbook, and the other two at the end of the group.
- **Card images** can show one widget of a linked view closer (`canvas`,
  `wheel`, `drag`, `fit`: the 3D CellCloud) or part of an output (`part`: the
  top row of the CST Clustergrams).

Examples worth adding, as time allows (each highlights something particular to
Celldega):

- [ ] A NeighborhoodCloud example (neighborhoods in 3D across aligned sections).
- [ ] Alpha shapes on their own: one cell type's shapes, their overlap, and what
  lies inside them. Today they are the second half of the breast cancer
  neighborhood notebook.
- [ ] A `DatasetCollection` of a real cohort (the colorectal cancer sections),
  beside the simulated Feature Spaces notebook.
- [ ] Gradients on a second tissue, such as tumor margins in the cohort.
- [ ] More public cohorts as group landscapes.
- [ ] The cohort's niches as polygons on every section at once, when a group
  landscape can draw neighborhoods for all its datasets (see
  `src/celldega/viz/ROADMAP.md`).
- [ ] A Clerk demo on the Visualizations and Clerk pages: a saved conversation
  replayed by the demo player (see `src/celldega/viz/ROADMAP.md`).

## Update, 2026-12-20: cohort tutorial rerun on 0.31.0

The cohort tutorial (`Xenium_HCRC_Cohort_Landscape-Clustergram-Enrich`) was
re-executed in a clean environment (`celldega[scanpy]==0.31.0` from PyPI;
`CELLDEGA_ESM_VERSION=0.31.0`), with a new section: `dega.nbhd.tissue_context`
makes each section's tissue border and each cluster's neighborhood (cells from
the sections' DegaFiles, clusters from the cohort AnnData), and the group
landscape takes them as `tissue_border=` and `cluster_nbhd=`. The mini map is
left at its default (`"auto"`); the text says how to bring it up and keep it.
Its version check now asks for 0.31.0.

Checked in a browser on the built page, which has no kernel: the mini map while
zooming (three outlines, then one section's) and kept with a click on the scale
bar; the tissue borders after a click on a cluster; a cluster's neighborhood
after a click on a tile, and the default view after a second click. The view at
rest is as before, so the card image was not captured again.

The outlines add 1.3 MB of widget state (the notebook file grows from 21 to
26 MB, most of it the indentation of their coordinates). The hexagonal niches
notebook still loads 0.30.1, and the other listed notebooks 0.30.0. A copy from
before is in `notebooks/backup_docs_examples_2026-12-20/` (not tracked).

When checking a page, make sure the port is free first: a server left from an
earlier build on 8791 answers with the old site.

## Update, 2026-12-19: cohort notebooks rerun on 0.30.1

The two cohort notebooks (the tutorial and the hexagonal niches) were
re-executed in a clean environment (`celldega[scanpy]==0.30.1` from PyPI;
`CELLDEGA_ESM_VERSION=0.30.1`), so their group landscapes load the 0.30.1 front
end: dataset names above the images, a category selected on the first click,
and bars that cover every dataset. Their card images and the Landscape guide's
`group_landscape` screenshot were captured again. The other listed notebooks
still load 0.30.0. Copies from before are in
`notebooks/backup_docs_examples_2026-12-19/` (not tracked).

## Update, 2026-12-16: listed notebooks rerun on 0.30.0

The listed example notebooks were re-executed in a clean environment
(`uv venv`; `celldega==0.30.0` from PyPI with Scanpy 1.11.5, Squidpy 1.8.4,
AnnData 0.12; `CELLDEGA_ESM_VERSION=0.30.0`;
`--ExecutePreprocessor.kernel_name=python3`), so this section supersedes the
version pins in the refresh queue below. Copies of every notebook as it was
before are in `notebooks/backup_docs_examples_2026-12-16/` (not tracked).

Of the 30 listed notebooks, 24 now save widgets that load the 0.30.0 front end,
with no embedded bundle and every view's state saved:

- **Tutorials:** Atera kidney, Atera hippocampus, breast cancer and colorectal
  cancer Landscape-Matrix, Visium HD CRC, Scanpy-Squidpy Xenium pancreas, the
  new Xenium colorectal cancer cohort, Broad-Allen visualization, Chromium PBMC,
  Tabula Sapiens.
- **Brief notebooks:** Landscape View Xenium, Landscape from a Local Server,
  CellCloud Thick MERFISH, Landscape-Heatmap Visium-HD, Custom Segmentation
  (its Landscape only, see below), the three Atera kidney reviews, gradient
  neighborhoods, hexagonal niches, the three collection notebooks, the Clerk
  case.

Source changes made for the reruns:

- **Atera kidney:** four widgets had `widget._esm = <the local bundle>` to carry
  a fix from a branch; removed, since 0.30.0 has it (file 81.5 MB to 38.3 MB,
  page 72 MB to 27 MB).
- **Broad-Allen visualization:** its four pins moved from `0.28.0a5` /
  `0.28.0-alpha.5` to `0.30.0`. Its `%pip install` cell is left unexecuted: run
  in the docs environment it records local folders in its output.
- **Chromium PBMC:** its kernel was `dega` (a local environment); now `python3`.
- **CellCloud Thick MERFISH, Landscape-Heatmap Visium-HD:** development setup
  removed (`CELLDEGA_LOCAL_ESM`, `ANYWIDGET_HMR`, autoreload).
- **Custom Segmentation:** only the import and Landscape cells were run (in a
  scratch notebook) and their outputs and widget state put back; the
  pre-processing output is from the original run, and the notebook says so.
  This closes the missing widget state; the inputs are still not hosted.
- **Scanpy-Squidpy Xenium pancreas:** still reads a Xenium bundle from
  `notebooks/data/xenium_data/` and writes an `.h5ad` beside it, so it runs only
  in a checkout that has the bundle.

Not rerun, and why:

| Notebook | State | What it needs |
| --- | --- | --- |
| Atera Breast Cancer Landscape-Clustergram | Saved widgets pin 0.26.1 | A machine with room for its download (about 5 GB) |
| UMAP-Cluster Pancreas Xenium | Embedded bundle; uses `dega.clust.hc`, `dega.viz.Matrix` and `dega.viz.landscape_matrix`, which no longer exist | A rewrite, or retiring it: its intro now points to the current notebooks |
| Broad-Allen preprocessing and alignment | No widgets; text says Celldega 0.29 | Not attempted: a long alignment of 3.8 million cells. Nothing in it loads a front end, so no saved state is out of date |
| Atera Pre-process | A recipe, never executed | An Atera output bundle |
| Atera Pre-process with H&E | A recipe, no widgets | An Atera output bundle and a larger machine |

To rerun one notebook:

```bash
cd docs/examples
CELLDEGA_ESM_VERSION=0.31.0 jupyter nbconvert --to notebook --execute --inplace \
  --ExecutePreprocessor.timeout=3600 --ExecutePreprocessor.iopub_timeout=240 \
  --ExecutePreprocessor.kernel_name=python3 tutorial_notebooks/<notebook>.ipynb
```

Then rebuild the docs and re-capture its card image
(`python scripts/docs_screenshots/example_cards.py <notebook name>`).

The two cohort notebooks (the tutorial and the hexagonal niches) read
`Xenium_V1_Human_Colon_Cancer_P1-P2-P5/Xenium_V1_Human_Colon_Cancer_P1-P2-P5.h5ad`
from Celldega Supporting Data on Hugging Face. The file, a README and the
script that made it were uploaded on 2026-12-18 from
`data/hf_upload/Xenium_V1_Human_Colon_Cancer_P1-P2-P5/` (not tracked); the
hosted file's SHA-256 matches the local one.

## Do these first

1. [ ] Repair and rerun **Custom Segmentation**: its saved widget output has no
   saved widget state. Host the segmentation inputs needed to reproduce it.
2. [ ] Validate the **local DegaFiles** workflow from a clean notebook. The local
   server guide contains local-server instructions, but its executed demo uses
   a GitHub URL. Keep the published demo remote so it works for readers, and
   clearly identify the local steps they should run themselves.
3. [x] The **Atera breast cancer neighborhood** notebook runs from hosted data
   (2026-12-18). Nothing had to be uploaded: the hosted
   `WTA_Preview_FFPE_Breast_Cancer_outs_AnnData_clustered.h5ad` holds the main
   tutorial's processed AnnData with Leiden clusters added (the same 170,022
   cells, in the same order, that the tutorial's filters keep from the hosted
   raw counts, and the same 18,028 genes). The notebook reads the cells' names
   and UMAP coordinates from it with `fsspec` and `h5py` (about 15 MB of 5 GB)
   when the local processed file is absent, and was rerun on 0.30.0 from an
   empty folder: its counts and its niche table equal the saved 0.26.0 run's.
4. [ ] Publish a small **aligned H&E DegaFiles example**, then rerun its notebook
   against a shared URL. It currently depends on checkout helpers and localhost.
5. [ ] Refresh the five main linked tutorials: **Chromium PBMC**, **Atera kidney**,
   **Atera breast cancer**, **Atera neighborhoods**, and **Visium HD CRC**. Then
   record screenshots from those refreshed views.

## Release and rerun order

The npm registry currently reports `latest=0.27.0` and
`alpha=0.28.0-alpha.4`; `0.28.0` is not published. Python's `0.28.0a4` spelling
is not the npm version spelling. Do not embed an unpublished `celldega@0.28.0` URL.

The next prepared release is Python `0.28.0a5` and npm `0.28.0-alpha.5`.
The Broad–Allen 3D visualization notebook now pins these versions, including
its four saved widgets. Publish the npm package before deploying that notebook;
the gallery continues to use the documentation bundle.

- [ ] Test against the current checkout before publication; use the local bundle
  for development checks when the matching package is not yet published.
- [ ] Publish the matching JavaScript package before the final documentation
  reruns, then set `CELLDEGA_ESM_VERSION` to that published npm version.
- [ ] Rerun the notebook, save widget state, and build the docs. Merely replacing
  `_esm` version strings does not regenerate the Python state or its outputs.
- [ ] Open the built page without a live kernel and test gene search, cluster
  selections, linked selections, and any UMAP/XY or image-source controls.

See [Contributing](../CONTRIBUTING.md#-rendering-docs-notebooks-widget-embedding)
for embedding commands. Recorded version numbers below describe saved state,
not necessarily the current Python source.

## Listed notebook refresh queue

All paths in this table are under `docs/examples/`. "Already hosted" means the
referenced files or directories were present in the inspected data repository;
GitHub-hosted DegaFiles can stay on GitHub if their browser access works.

| Priority | Notebook | Evidence and rerun work | Data work |
| --- | --- | --- | --- |
| P0 | [Custom Segmentation](../docs/examples/brief_notebooks/Custom_Segmentation.ipynb) | One saved widget output, zero saved widget states; development HMR setup remains. Rerun and embed state. | Host the `cellpose2` segmentation inputs under a documented path. Existing visual DegaFiles are on GitHub; migrating them is optional. |
| P1 | [Landscape from a Local Server](../docs/examples/brief_notebooks/Landscape_Local_Server.ipynb) | Saved state pins 0.26.0; the live demo uses remote data, while the local steps are in Markdown. Verify local instructions separately and explain the distinction. | No new upload is required for the existing remote preview. Use a downloadable small DegaFiles fixture if adding a fully reproducible local exercise. |
| P1 | [Scanpy–Squidpy Xenium Pancreas](../docs/examples/tutorial_notebooks/Scanpy-Squidpy_Xenium_Pancreas.ipynb) | Saved state pins 0.24.2; source starts from a checkout-specific raw-data path. Rerun from a documented input/download step; replace deprecated `mat.clust()` in the example source. | Pancreas AnnData already exists on HF. Verify its metadata against this workflow before reusing it; alternatively document the vendor raw-data download. |
| P1 | [Atera preprocessing](../docs/examples/brief_notebooks/Atera_Pre-process.ipynb) | Two code cells, neither executed, no saved preview. Test the recipe with the intended bundle; a code-only preprocessing recipe need not embed an expensive full run. | Current `EA_s3_broad_DX002` input is a local sample. Choose a shareable source bundle or document how to obtain it, and provide a prepared output preview. Uploading the full raw instrument bundle is not necessary. |
| Done | [Atera breast cancer neighborhoods](../docs/examples/tutorial_notebooks/Atera_Breast_Cancer_Neighborhood_Exploration.ipynb) | Rerun on 0.30.0 (2026-12-18). It reads the cells' names and UMAP coordinates from the hosted AnnData when the main tutorial's processed file is absent. | None: the hosted `WTA_Preview_FFPE_Breast_Cancer_outs_AnnData_clustered.h5ad` was checked to hold the same cells and genes as the processed AnnData. |
| P1 | [Chromium PBMC](../docs/examples/tutorial_notebooks/Scanpy_Chromium.ipynb) | Saved state pins 0.28.0-alpha.1. Refresh UMAP/XY, marker dot plots, single-cell Clustergram, and Enrich with the matching release. | `pbmc3k/pbmc3k.zarr`, `pbmc3k_leiden_markers.zarr`, and `pbmc3k_raw.h5ad` are already hosted. No new upload is indicated by this audit. |
| P1 | [Atera kidney](../docs/examples/tutorial_notebooks/Atera_Kidney_Landscape-Clustergram.ipynb) | Saved state includes both 0.27.0 CDN shims and an approximately 10.8 MB inlined bundle. Regenerate consistently and test Yearbook/Composition as well as linked views. | `Atera_v1_WTA_Kidney_non_diseased_FFPE.h5ad` is already on HF; DegaFiles use a fixed GitHub revision. Migration is optional. |
| P1 | [Atera breast cancer](../docs/examples/tutorial_notebooks/Atera_Breast_Cancer_Landscape-Clustergram.ipynb) | Saved state pins 0.26.1. Rerun and verify the current Scanpy/AnnData flow and linked controls. | Raw matrix and a clustered AnnData already exist on HF. A validated processed cache would support this notebook and the neighborhood tutorial. |
| P1 | [Visium HD CRC](../docs/examples/tutorial_notebooks/Visium_HD_Human_CRC_Landscape-Clustergram-Enrich.ipynb) | Saved state pins 0.27.0. Rerun marker calculations, linked views, and the goblet-cell sub-analysis. | `crc_cluster.h5ad`, `crc_raw_feature_cell_matrix.h5`, `cluster-4_sub-cluster.h5ad`, and `Meta_crypt_clusters_with_vivid_colors.csv` are already hosted. No missing upload was identified. |
| P2 | [Pancreas islet gradients](../docs/examples/brief_notebooks/Gradient_Neighborhood_Pancreas_Islets.ipynb) | Saved state pins 0.27.0. Recheck neighborhood geometry, units, composition, and stored relationships. | Pancreas AnnData is already on HF; DegaFiles are on GitHub. Optionally save the final gradient geometry and summary matrices to shorten reruns. |
| P2 | [CellCloud thick MERFISH](../docs/examples/brief_notebooks/Landscape-3D_thick_MERFISH.ipynb) | Saved state imports the docs' local bundle; source forces `CELLDEGA_LOCAL_ESM=1`. Verify the built page and use a published version for a portable notebook export. | DegaFiles and `df_sig.parquet` already use GitHub. No mandatory HF migration. |
| P2 | [Landscape View Xenium](../docs/examples/brief_notebooks/Landscape_View_Xenium.ipynb) | Saved state pins 0.24.2. Rerun and confirm that the linked expression selection matches the displayed dataset. | DegaFiles and signatures are on GitHub. A more neutral sample name/title would make the ovarian-cancer example easier to identify. |
| P2 | [Landscape–Heatmap Visium HD](../docs/examples/brief_notebooks/Landscape-Heatmap-Visium-HD.ipynb) | Saved state inlines approximately 7.6 MB of JavaScript; HMR setup remains. Update terminology to Clustergram and rerun. | DegaFiles and signatures are on GitHub. Migration is optional. |
| P2 | [UMAP–Cluster Pancreas](../docs/examples/brief_notebooks/UMAP-Cluster_Pancreas_Xenium.ipynb) | Saved state inlines approximately 7.6 MB; source uses local SpatialData/AnnData paths and HMR setup. Refresh or consolidate with the Scanpy–Squidpy tutorial. | Reuse the existing hosted pancreas AnnData if compatible, or add a reproducible source-data preparation step. |
| P2 | [Broad–Allen mouse-brain preprocessing](../docs/examples/tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Align.ipynb) and [visualization](../docs/examples/tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Viz.ipynb) | Restored under Spatial Transcriptomics → 3D Spatial Transcriptomics. The preprocessing writer uses the current `pre.write_point_cloud_dataset`. Original analysis results and figures are retained; the saved Viz widgets use the current docs bundle, hosted compact Zarr, and a whole-brain camera. Recheck the full analysis during the release rerun. | The clustered H5AD is already on HF, and both alignment variants and slice-35 DegaFiles are on GitHub. No new upload is needed to restore these examples. |

P0 is a concrete saved-output problem; P1 is the onboarding/release queue; P2
is a useful follow-up. Old version pins alone do not establish that a widget is
broken.

## Unlisted, excluded, and orphaned work

Keep analysis review separate from final documentation publication. These
notebooks do not need to enter the 0.28.0 changelog.

| Notebook or group | Current state | Required work before promotion |
| --- | --- | --- |
| [Aligned H&E](../docs/examples/tutorial_notebooks/Xenium_Aligned_HE.ipynb) | Unlisted; six code cells unexecuted, no widget state; local helper and localhost dependencies. | Upload the cropped DegaFiles, transform/alignment provenance, and source/license notes. Replace the checkout-only display path with a hosted preview; rerun and capture fluorescence/H&E screenshots. |
| [Tabula Sapiens](../docs/examples/tutorial_notebooks/Tabula_Sapiens_Landscape-Clustergram-Enrich.ipynb) | Unlisted notebook; public gallery; saved state pins 0.28.0-alpha.2. | All five referenced Zarr directories, preparation notebook, README, and license are already hosted. Refresh saved widgets and test on a fresh browser; a full data re-upload is not indicated. |
| [MIX-seq drug screen](../docs/examples/tutorial_notebooks/MIX-seq_Drug_Screen_Landscape-Clustergram-Enrich.ipynb) | Unlisted; saved state pins 0.28.0-alpha.1. | H5AD, both referenced Zarr directories, and preparation notebook are already hosted under `McFarland_2020/`. Review the analysis and refresh linked views before promotion. |
| [Flex CITE-seq PBMC](../docs/examples/tutorial_notebooks/Flex_CITE-seq_PBMC_Landscape-Clustergram-Enrich.ipynb) | Excluded while revised; saved state pins 0.27.0. | H5MU and `matrices/cell_types.zarr` plus `cluster_markers.zarr` already exist on HF. Refresh and review RNA/protein interpretation, then restore the notebook, index, and gallery links together. |
| [CCLE/DepMap series](../notebooks/CCLE_Multiomics_README.md), chapters 00–09 | Ten docs notebooks excluded; visual chapters pin 0.26.1; inputs/archive are local. | Finalize the chosen data release, publish the processed `ccle_multiomics.h5mu` plus source/provenance information if redistribution permits, add a download path, then rerun 00 followed by 01–09. The inspected HF repo has no CCLE directory/archive. |
| Atera biological exploration (`docs/examples/tutorial_notebooks/Atera_Breast_Cancer_Biological_Exploration.ipynb`) | Untracked local draft; built locally but absent from nav; unexecuted, with no widget state. Its preparation helpers are also local, untracked files. | Keep it out of ordinary local search while being prepared, then deliberately add the notebook and helpers when ready. Publish `marker_<family>.h5ad`, cell observations, niche summaries and geometry, and remove local-only transform paths before rerunning. |
| [Visium HD mouse lung](../docs/examples/brief_notebooks/Visium-HD_Landscape_Mouse_Lung_FF.ipynb) | Built but absent from nav; old inlined bundle. | Either promote it with a current rerun and clear gallery/tutorial role, or mark it unlisted/exclude it. Existing DegaFiles are on GitHub. |
| AIFI Olink plasma proteomics | A path is declared in `not_in_nav`, but that notebook is absent from `docs/examples/` in this checkout. | Locate the intended source/data and complete its review, or remove the stale declaration. |
| Older `1.0_Preprocess_and_Align` / `2.0_Viz_CellCloud` drafts | Superseded by the restored, listed Broad–Allen E15.5 Align/Viz pair. | Use the listed notebooks for the current workflow; keep the old draft paths excluded. |

## What actually needs uploading

### Needed to make the current exercises reproducible

- [ ] **Custom segmentation:** the Cellpose input files used by the notebook,
  or a small equivalent fixture; document how they were generated. Keep the
  existing GitHub DegaFiles preview or migrate it separately.
- [x] **Atera neighborhoods:** nothing to upload. The hosted
  `WTA_Preview_FFPE_Breast_Cancer_outs_AnnData_clustered.h5ad` is the processed
  breast cancer AnnData with Leiden clusters added, and the notebook now reads
  its cell list from it (2026-12-18).
- [ ] **Aligned H&E:** a small complete DegaFiles directory containing the
  fluorescence and aligned H&E pyramids, plus alignment/source metadata.
- [ ] **Atera preprocessing preview:** a shared prepared output for the chosen
  sample, or a smaller public sample with the same workflow. The raw bundle can
  remain at the instrument vendor or institutional source.

### Needed only if the drafts are promoted

- [ ] **Atera biological exploration:** marker/signature H5ADs, cell observations,
  niche summaries/geometry, and the preparation helpers or a reproducible recipe.
- [ ] **CCLE:** the selected processed MuData archive and its provenance; optional
  saved Matrix Zarr views can avoid recalculating each chapter's clustering.
- [ ] **Small alignment fixture (optional):** the restored mouse-brain notebooks
  cover the full workflow; a smaller multi-slice AnnData, saved transform, and
  point-cloud DegaFiles would make experimentation faster.

For each upload, preserve the full DegaFiles/Zarr directory structure and record
source URLs, data versions, license/attribution, preparation code and parameters,
units, cell-ID conventions, and checksums. Pin a revision in the final notebook.
Test one representative image tile, gene lookup, and range request where packed
row-group storage is used. An existing H5AD/H5MU input does not automatically
mean every optional cached analysis output has been published.

## Screenshots and videos

Capture screenshots after refreshing the corresponding examples so the controls
match the released widgets. Keep the first screenshot close to the guide's
opening explanation, followed by a short caption and a few actions to try.

| Order | Page | Capture |
| --- | --- | --- |
| 1 | Landscape | Tissue with cells/transcripts and an image; UMAP/XY with a selected gene or neighborhood. Use Atera kidney and PBMC for the main views. |
| 2 | Clustergram | A clustered heatmap and a marker-gene dot plot showing dendrograms, metadata tracks, and the view/marker control. |
| 3 | Linked Landscape–Clustergram–Enrich | One selected cell group, its expression pattern, and enrichment together, with the selection visible. |
| 4 | Yearbook | A meaningful cell selection displayed as portraits with a consistent zoom. |
| 5 | Enrich | A selected term, its genes, and the library selector. |
| 6 | Composition | Cell-type proportions across groups; show how the counts/proportions toggle changes interpretation. |
| 7 | CellCloud / linked CellCloud–Clustergram | An informative 3D angle and a corresponding selected cell group or gene. |
| 8 | NeighborhoodCloud | Neighborhood regions with selected on-demand cell detail; a current hosted example is still needed. |
| 9 | Aligned H&E | The same region and overlays on fluorescence and H&E backgrounds. |

Then record short narrated walkthroughs in the same order. A useful recording
shows the question, the inputs, three or four interactions, and how to read the
result. Keep the existing linked-workflow video as the shared introduction until
widget-specific videos are available; link to it rather than duplicating a large
embed on every page.

## Method-to-example coverage and follow-up

The Python overview now describes all nine previously listed modules, plus QC,
and points to actual examples or reference walkthroughs. The remaining gaps are:

| Area | Existing coverage | Next useful example |
| --- | --- | --- |
| `pre` | Atera recipe, custom segmentation, aligned H&E guide | A small downloadable raw-to-DegaFiles fixture with a hosted finished preview. |
| `viz` / `clust` | PBMC, Atera, Visium, linked guides | Refresh their saved state, then add screenshots and controls to the shorter widget guides. |
| `nbhd` / `collection` | Atera niches and pancreas gradients; the latter stores a NeighborhoodCollection | Keep calculations on plain objects and storage in the collection visibly distinct. |
| `dataset` | Reference construction/population/signature examples | A small two-sample notebook demonstrating DatasetCollection, Composition, and a signature Clustergram. |
| `set` | Reference membership/signature/overlap examples | Compare two clusterings of the same cells, with membership overlap and expression summaries. |
| `select` | Reference filters/samplers and Yearbook guide | A reproducible Selector → Selection → Yearbook notebook; current portrait examples do not demonstrate Selector directly. |
| `align` | Restored Broad–Allen preprocessing/Viz notebooks, current API, and 3D gallery | Add a smaller serial-slice fit/save/reload/apply fixture; keep aligned H&E import separate from estimating transforms. |
| `qc` | New API page; older [development QC notebook](../notebooks/Segmentation_QC.ipynb) | Update the QC notebook with a shared fixture and explain what the metrics mean before publishing. |

Additional maintenance:

- [ ] Run the most prominent notebooks in a fresh environment; saved outputs
  without recorded errors do not establish current reproducibility.
- [ ] Make the Getting Started first example runnable without placeholder URLs
  or an already defined `adata`.
- [ ] Resolve the two orphaned notebooks above: absent navigation is not the same
  as `not_in_nav`; ordinary orphan pages can still appear in site search.
- [ ] Configure the canonical `site_url` before relying on sitemap coverage.
  The current build's sitemap is empty because it has no site URL configured.
- [ ] Triage API docstring warnings, especially arguments described in docstrings
  but accepted through `**kwargs`; the build succeeds but remains noisy.
- [ ] Add a tested Manifold workspace/bucket walkthrough when the exact endpoint
  and access setup are available. The linked Manifold article establishes the
  deployment use case, not a step-by-step bucket configuration.
- [ ] Extend the [Manifold page](../docs/getting-started/cloud-usage/manifold.md)
  under Getting Started → Cloud Usage. It covers creating a Celldega
  environment, finding and running the prepared notebook, updating Celldega,
  and downloading data to a local computer (temporary AWS credentials, the
  bucket and project path, and the AWS CLI). Still to add: how the workbenches
  are set up, including where `workbench/data/instrument_data` sits under the
  project's S3 path. Test the download commands from outside Manifold.
- [ ] Deferred: a linked Clustergram–Enrich demo under the Landscape–Clustergram
  one on the Visualizations page. It was left out so the page does not hold
  another Clustergram (see their memory use below); revisit once that is
  lower. `docs/assets/js/linked_examples.js` already links
  an Enrich panel when a page gives it one (`data-linked-view="enrich"`); the
  demo script needs a way to do what a click on a column label does (send that
  column's top genes to Enrich), which the Clustergram's settings do not offer
  yet.
- [ ] Look into the Clustergram's memory use in a web page. Measured in
  headless Chrome after garbage collection: the Tabula Sapiens preview page
  holds about 218 MB and the linked hippocampus example about 196 MB, against
  62 MB for a page with the kidney Landscape and 18 MB for a page without a
  live view.
- [ ] Consider naming the gallery category “Single-cell and multi-omics” now that
  it includes Tabula Sapiens, while keeping gallery and navigation order aligned.

Keep public pages focused on how to use Celldega. Track reruns, upload status,
and unfinished example promotion in this maintainer checklist.
