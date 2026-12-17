# Welcome to Celldega's Documentation

<div class="viz-preview">
  <p class="viz-preview-status" role="status">Loading an interactive Landscape…</p>
  <div id="home-landscape"></div>
</div>

<div style="text-align: justify; font-size: 0.9em; color: gray; margin-top: 10px;">
    Celldega Landscape of an Atera whole-transcriptome section of non-diseased human kidney (399,120 cells), a <a href='https://www.10xgenomics.com/datasets' target='_blank'>10x Genomics</a> dataset read from <a href='https://github.com/broadinstitute/Celldega_Atera_v1_WTA_Kidney_non_diseased_FFPE' target='_blank'>DegaFiles on GitHub</a>. Press the play button for a guided demo, or explore it yourself: scroll to zoom into glomeruli, tubules, and individual transcripts, drag to pan, and click a cell cluster or gene. Open a <a href='gallery/gallery_atera_kidney/'>larger view</a> in the Gallery.
</div>

Celldega is a spatial and single-cell analysis and visualization library developed by the [Spatial Technology Platform](https://www.broadinstitute.org/spatial-technology-platform) at the [Broad Institute of MIT and Harvard](https://www.broadinstitute.org/). Explore large spatial datasets, including datasets with over 1 billion transcripts, and single-cell atlases with over a million cells, alongside analysis workflows using [scverse](https://scverse.org/) tools such as Scanpy and Squidpy.

- [Getting Started](getting-started/index.md)
- [Installation](getting-started/installation.md)
- [Visualizations](visualizations/index.md)
- [GitHub Repository](https://github.com/broadinstitute/celldega)

## What's New

### Atera

Visualize 10x Atera whole-transcriptome data in Celldega. The [Atera Kidney Landscape-Clustergram](examples/tutorial_notebooks/Atera_Kidney_Landscape-Clustergram.ipynb) tutorial explores 399,120 cells and over 1 billion transcripts in a human kidney section with linked Landscape, Clustergram, and Yearbook views, including cell-type composition around glomeruli.

<div style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; max-width: 100%;">
    <iframe src="https://www.youtube.com/embed/cVKc2mcMqSA" title="Atera human kidney tutorial in Celldega" style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0;" allowfullscreen></iframe>
</div>

### Visium HD Colorectal Cancer Tutorial Video

This video shows how to link a Landscape, Clustergram, and Enrich to analyze a Visium HD human colorectal cancer dataset. Follow along in the [Visium HD Human CRC Landscape-Clustergram-Enrich](examples/tutorial_notebooks/Visium_HD_Human_CRC_Landscape-Clustergram-Enrich.ipynb) tutorial.

<div style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; max-width: 100%;">
    <iframe src="https://www.youtube.com/embed/IjGsIykVIUE" title="Visium HD human colorectal cancer tutorial in Celldega" style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0;" allowfullscreen></iframe>
</div>

### 3D Developing Mouse Brain

Explore 3.8 million cells from 43 aligned Xenium sections of an E15.5 mouse brain as a 3D CellCloud. Open the [interactive CellCloud gallery](gallery/gallery_broad_allen_mouse_brain_3d.md) using compact Parquet DegaFiles, or follow the [visualization notebook](examples/tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Viz.ipynb) using AnnData Zarr on Hugging Face to link CellCloud with a Clustergram.

<div style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; max-width: 100%;">
    <iframe src="https://www.youtube.com/embed/a9fSskh1A1g" title="Broad-Allen Developing Mouse Brain E15.5 in 3D" style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0;" allowfullscreen></iframe>
</div>

## bioRxiv Preprint

Our preprint, <a href="https://www.biorxiv.org/content/10.64898/2026.08.13.744672v2" target="_blank" rel="noopener noreferrer" style="color:var(--md-typeset-a-color); text-decoration:none;"><strong>Celldega: Integrated Toolkit for Visualization and Analysis of Spatial Data</strong></a>, is available on bioRxiv.

<a href="https://www.biorxiv.org/content/10.64898/2026.08.13.744672v2" target="_blank" rel="noopener noreferrer">
    <img src="assets/img/Celldega_Preprint_Fig1.png" alt="Figure 1 from the Celldega preprint" style="display:block; margin:1rem auto; width:75%; border:1px solid lightgray; border-radius:5px;">
</a>


## About

<img src="assets/img/Celldega_LOGO_Full Color_Transparent_Stacked.png" alt="Celldega Logo" style="display:block; margin:1em auto; width:25%;">

Celldega is named after a bodega, a small shop with all the essentials that is part of the fabric of a neighborhood.

Celldega is open source and available on [GitHub](https://github.com/broadinstitute/celldega).
