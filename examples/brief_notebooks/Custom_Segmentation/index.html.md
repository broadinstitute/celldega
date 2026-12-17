> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/brief_notebooks/Custom_Segmentation/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/brief_notebooks/Custom_Segmentation.ipynb>.

# Custom Segmentation

Add your own cell segmentation to a dataset's DegaFiles with `dega.pre.add_custom_segmentation`, then view it in a Landscape with `segmentation=...`. The example adds a Cellpose2 segmentation to the Xenium Prime human skin dataset.

The pre-processing cell needs the dataset's DegaFiles and the segmentation files on disk, and its output below is from the original run. The Landscape at the end reads the published result from GitHub and was rendered with Celldega 0.30.0.

```python
import celldega as dega
import os
dega.__version__
```

```text
'0.30.0'
```

## Download data if needed

Data source: https://www.10xgenomics.com/datasets/xenium-prime-ffpe-human-skin

```python
# ! curl -o data/Xenium_Prime_Human_Skin_FFPE_outs.zip https://cf.10xgenomics.com/samples/xenium/3.0.0/Xenium_Prime_Human_Skin_FFPE/Xenium_Prime_Human_Skin_FFPE_outs.zip
# ! unzip data/Xenium_Prime_Human_Skin_FFPE_outs.zip -d data/Xenium_Prime_Human_Skin_FFPE_outs
```

## Add custom segmentation

```python
path_dega_files="data/xenium_landscape_files/Xenium_Prime_Human_Skin_FFPE_outs"
path_segmentation_files="data/processed_data/xenium_skin/cellpose2/"

dega.pre.add_custom_segmentation(path_dega_files=path_dega_files,
                                 path_segmentation_files=path_segmentation_files)
```

```text

========Write meta gene files========
cbg is a dense DataFrame. Proceeding with dense operations.
Calculating mean expression
Calculating variance
All meta gene files are succesfully saved.
data/xenium_landscape_files/Xenium_Prime_Human_Skin_FFPE_outs/cbg_cellpose2

========Write gene-specific parquet files========
Processing gene 0: A2ML1
Processing gene 100: ADIPOR1
Processing gene 200: ANKRD40
Processing gene 300: ATF2
Processing gene 400: BDNF
Processing gene 500: CALCRL
Processing gene 600: CCL20
Processing gene 700: CD72
Processing gene 800: CFC1
Processing gene 900: CNKSR3
Processing gene 1000: CSNK1A1
Processing gene 1100: CYTH2
Processing gene 1200: DMKN
Processing gene 1300: DeprecatedCodeword_0994
Processing gene 1400: DeprecatedCodeword_15617
Processing gene 1500: DeprecatedCodeword_4666
Processing gene 1600: ECD
Processing gene 1700: EPCAM
Processing gene 1800: FANCC
Processing gene 1900: FMO3
Processing gene 2000: GALNS
... (119 lines in all)
```

```text
Done.

========Create cluster gene expression (df_sig)========
Cluster-specific gene expression signatures saved successfully.

========Save landscape parameters========
Done.
```

## Visualize Custom Segmentation Landscape files in Celldega

```python
base_url = 'https://raw.githubusercontent.com/broadinstitute/celldega_custom_cellpose2_Xenium_Prime_Human_Skin_FFPE_outs/main/Xenium_Prime_Human_Skin_FFPE_outs'

landscape_ist = dega.viz.Landscape(
    technology='Xenium',
    base_url = base_url,
    segmentation='cellpose2'
)

landscape_ist
```

*Output: an interactive widget, shown on the notebook's page.*
