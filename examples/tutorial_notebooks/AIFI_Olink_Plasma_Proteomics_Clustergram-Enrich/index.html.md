> A plain-text copy of a Celldega example notebook: its text, its code and its short text outputs. Widgets and figures are left out. Rendered, with its widgets: <https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/AIFI_Olink_Plasma_Proteomics_Clustergram-Enrich/>. Notebook file: <https://github.com/broadinstitute/celldega/blob/main/docs/examples/tutorial_notebooks/AIFI_Olink_Plasma_Proteomics_Clustergram-Enrich.ipynb>.

# Plasma Proteomics of Immune Health and Age (Olink)

The Allen Institute for Immunology's [Longitudinal Dynamics of Health and Age](https://apps.allenimmunology.org/aifi/insights/dynamics-imm-health-age/) study profiled the blood of healthy adults with several omics, including plasma proteomics with [Olink Explore](https://olink.com/products/olink-explore-3072). Olink measures the relative abundance of each protein as a Normalized Protein eXpression (NPX) value on a log2 scale. In this notebook we visualize the two Olink datasets from the study's [plasma proteomics downloads](https://apps.allenimmunology.org/aifi/insights/dynamics-imm-health-age/downloads/olink/) with Celldega Clustergrams:

* **Sound Life**: Olink Explore 1536 (four panels, about 1,470 assays) on 867 plasma samples from 96 donors, young adults (cohort BR1, 25 to 36 years old at their first visit) and older adults (cohort BR2, 55 to 65), each sampled at up to ten visits around yearly flu vaccinations.
* **Immunobiology of Aging** (cohort SF4): Olink Explore 3072 (eight panels, about 2,900 assays) on one plasma sample from each of 229 donors aged 40 to 89 and older.

In this notebook we will
* reshape each Olink table into an AnnData object of samples by assays, with the sample metadata (cohort, age, sex, CMV status, visit, and Olink batch) as `obs`
* cluster all Sound Life samples and check whether they group by donor, age group, sex, or Olink batch
* rank the proteins that mark each group of samples with scanpy's `rank_genes_groups`, and use the Clustergram's RANK slider to go from all proteins down to the strongest differences between groups
* compare donors at a single visit, and look at how plasma proteins change one week after flu vaccination
* find proteins associated with age in the Immunobiology of Aging cohort, run enrichment analysis on clusters of proteins with Enrich, and check the age-associated proteins against Sound Life's two age groups

### Load Data
Download `sound_life_all_olink.csv` and `imm-of-aging_all_olink.csv` from the [plasma proteomics downloads](https://apps.allenimmunology.org/aifi/insights/dynamics-imm-health-age/downloads/olink/) page into the repository's `notebooks/data/allen_institute_immunology` folder.

```python
from pathlib import Path

import anndata as ad
import celldega as dega
import numpy as np
import pandas as pd
import scanpy as sc
from scipy import stats
```

```python
# Find the repository's notebooks/data folder from the notebook's working directory.
working_dir = Path.cwd().resolve()
project_root = next(
    (
        directory
        for directory in (working_dir, *working_dir.parents)
        if (directory / "pyproject.toml").is_file() and (directory / "notebooks").is_dir()
    ),
    None,
)
data_dir = (project_root / "notebooks" if project_root else working_dir) / "data"
data_dir = data_dir / "allen_institute_immunology"

SOUND_LIFE_CSV = data_dir / "sound_life_all_olink.csv"
AGING_CSV = data_dir / "imm-of-aging_all_olink.csv"
missing = [path.name for path in (SOUND_LIFE_CSV, AGING_CSV) if not path.is_file()]
if missing:
    raise FileNotFoundError(f"Download {', '.join(missing)} into {data_dir}")
```

Each Olink file is a long table with one row per sample and assay. Along with the measurements, every row carries the sample's metadata: the donor, their cohort, sex, race, ethnicity, and cytomegalovirus (CMV) serostatus, the visit and the donor's age at the draw, and the Olink batch and plate. The `olink.NPX_norm` column holds the NPX values after the study's batch normalization, and `olink.LOD_norm` holds each assay's limit of detection (LOD) on the same scale.

The `load_olink` function below reshapes a file into an AnnData object with the samples as observations and the assays as variables:

* `X` holds `olink.NPX_norm`. A few assays (for example CXCL8, IL6, and TNF) are measured on every panel, and we average their measurements.
* `obs` holds the sample metadata. Each sample was run in a single Olink batch, so the batch is a sample attribute. Its four panels were split across plates, so the plate is not, and we leave it out.
* `var` holds each assay's panel, UniProt ID, and the fraction of samples below its LOD.

We name Sound Life samples by donor and visit (e.g. `BR1001 Flu Year 1 Day 0`), and Immunobiology of Aging samples by donor, since each donor has one sample. The original sample kit IDs, which also key the study's other omics, stay in `obs`.

```python
SAMPLE_COLUMNS = {
    "sample.sampleKitGuid": "Sample Kit",
    "subject.subjectGuid": "Donor",
    "cohort.cohortGuid": "Cohort",
    "subject.ageGroup": "Age Group",
    "subject.biologicalSex": "Sex",
    "sample.subjectAgeAtDraw": "Age",
    "subject.race": "Race",
    "subject.ethnicity": "Ethnicity",
    "subject.cmv": "CMV",
    "sample.visitName": "Visit",
    "sample.daysSinceFirstVisit": "Days Since First Visit",
    "olink.batch_id": "Batch",
}


def load_olink(path):
    long = pd.read_csv(
        path, dtype={"olink.batch_id": str, "sample.subjectAgeAtDraw": str}, low_memory=False
    )

    # Samples by assays, averaging assays that are measured on several panels.
    npx = long.pivot_table(
        index="sample.sampleKitGuid", columns="olink.assay", values="olink.NPX_norm", aggfunc="mean"
    )

    samples = long.drop_duplicates("sample.sampleKitGuid").set_index(
        "sample.sampleKitGuid", drop=False
    )
    samples = samples[[column for column in SAMPLE_COLUMNS if column in samples]]
    samples = samples.rename(columns=SAMPLE_COLUMNS).loc[npx.index]
    # Ages above 89 are reported as "89+".
    samples["Age"] = pd.to_numeric(samples["Age"].str.rstrip("+"))
    samples["Ethnicity"] = samples["Ethnicity"].fillna("Not reported")
    samples["Batch"] = "Batch " + samples["Batch"]

    by_assay = long.groupby("olink.assay")
    panel = (
        by_assay["olink.panel"]
        .first()
        .where(by_assay["olink.panel"].nunique() == 1, "Multiple panels")
    )
    below_lod = (
        (long["olink.NPX_norm"] < long["olink.LOD_norm"]).groupby(long["olink.assay"]).mean()
    )
    assays = pd.DataFrame(
        {"Panel": panel, "UniProt": by_assay["olink.uniprot_id"].first(), "Below LOD": below_lod}
    ).loc[npx.columns]

    adata = ad.AnnData(npx.to_numpy(dtype="float32"), obs=samples, var=assays)
    one_sample_per_donor = samples["Donor"].is_unique
    adata.obs_names = (
        samples["Donor"] if one_sample_per_donor else samples["Donor"] + " " + samples["Visit"]
    )
    adata.obs.index.name = None
    adata.var.index.name = None
    return adata


sound_life = load_olink(SOUND_LIFE_CSV)
sound_life
```

```text
AnnData object with n_obs × n_vars = 867 × 1472
    obs: 'Sample Kit', 'Donor', 'Cohort', 'Age Group', 'Sex', 'Age', 'Race', 'Ethnicity', 'CMV', 'Visit', 'Days Since First Visit', 'Batch'
    var: 'Panel', 'UniProt', 'Below LOD'
```

Most Sound Life donors were sampled at ten visits over about a year and a half: before (Day 0), one week after (Day 7), and about three months after (Day 90) their flu vaccinations in two consecutive years (Flu Year 1 and 2), a Day 0, 7, and 90 series in between (Immune Variation), and a few stand-alone visits.

```python
pd.crosstab(sound_life.obs["Visit"], sound_life.obs["Age Group"])
```

```text
Age Group                Older Adult  Young Adult
Visit                                            
Flu Year 1 Day 0                  45           47
Flu Year 1 Day 7                  45           47
Flu Year 1 Day 90                 45           44
Flu Year 1 Stand-Alone            14            0
Flu Year 2 Day 0                  44           40
Flu Year 2 Day 7                  44           39
Flu Year 2 Day 90                 44           38
Flu Year 2 Stand-Alone             6           16
Flu Year 3 Stand-Alone            26           21
Immune Variation Day 0            46           43
Immune Variation Day 7            46           43
Immune Variation Day 90           45           39
```

### Building Clustergrams
The `olink_matrix` function below builds and clusters a Celldega `Matrix`, the data behind a Clustergram, from an Olink AnnData. The assays become the rows, and the samples become the columns. We show every assay that was measured in all of the samples (`complete_assays`), since clustering needs complete data. This includes assays that are often below their LOD, and their fraction of samples below LOD is shown as a row bar. `Matrix.norm` Z-scores each assay across the samples, so the colors show which samples have high or low levels of each protein. We cluster with cosine distance and average linkage, the `Matrix.cluster` defaults.

To see which assays differ between groups of samples, `rank_markers` ranks the assays that mark each group with scanpy's [`rank_genes_groups`](https://scanpy.readthedocs.io/en/stable/generated/scanpy.tl.rank_genes_groups.html) (a Wilcoxon rank-sum test of each group versus the other samples). The groups can be any sample attribute, such as the age group, or clusters of samples cut from the column dendrogram (`add_sample_clusters`). With markers ranked, `olink_matrix` clusters with `view="rank_genes_groups"`, which adds a RANK slider to the Clustergram. Its stops keep each group's top 1, 2, 5, 10, 25, 50, or 100 markers, re-clustered, and its "all" stop shows every assay. Moving the slider raises or lowers the number of assays shown, from the strongest differences between the groups to the full set.

The columns are colored by sample metadata, including the Olink batch, and the numeric age is shown as a bar. The rows are colored by Olink panel, with the fraction of samples below LOD as a bar. Hovering over a row or column shows its values, and the category legend in the Clustergram toggles each category.

```python
# Categories with fixed colors; Celldega picks colors for the others (visits, batches, panels).
CATEGORY_COLORS = {
    "Young Adult": "#1f77b4",
    "Older Adult": "#ff7f0e",
    "Female": "#d62728",
    "Male": "#2ca02c",
    "Positive": "#9467bd",
    "Negative": "#c7c7c7",
    "Equivocal": "#8c564b",
    "Same batch": "#c7c7c7",
    "Different batches": "#e377c2",
}

ROW_ATTR = ["Panel", "Below LOD"]
# RANK slider stops: each group's top markers, unioned.
MARKER_LEVELS = [1, 2, 5, 10, 25, 50, 100]


def complete_assays(adata):
    # Clustering needs complete data, so keep the assays measured in every sample.
    return adata[:, ~np.isnan(adata.X).any(axis=0)].copy()


def rank_markers(adata, groupby):
    # Rank the assays that mark each group of samples, each group versus the other samples.
    # The Matrix reads the ranks from adata.uns["rank_genes_groups"].
    adata.obs[groupby] = adata.obs[groupby].astype("category")
    # The ranks come from the test scores. scanpy's log fold changes assume log1p-transformed
    # counts, which NPX values are not, so silence the warnings from computing them.
    with np.errstate(invalid="ignore", divide="ignore"):
        sc.tl.rank_genes_groups(adata, groupby, method="wilcoxon")


def top_markers(adata, n=10):
    # Each group's top markers, best first.
    return pd.DataFrame(adata.uns["rank_genes_groups"]["names"][:n])


def olink_matrix(adata, name, col_attr, row_attr=ROW_ATTR, zscore=True):
    mat = dega.clust.Matrix(
        adata,
        col_attr=col_attr,
        row_attr=row_attr,
        global_colors=CATEGORY_COLORS,
        name=name,
    )
    if zscore:
        mat.norm("row", by="zscore")
    if "rank_genes_groups" in adata.uns:
        return mat.cluster(view="rank_genes_groups", levels=MARKER_LEVELS)
    return mat.cluster()


def add_sample_clusters(adata, mat, n_clusters):
    # Label each sample with its branch of the column dendrogram, cut into `n_clusters` branches.
    clusters = mat.cut_tree(axis="col", n_clusters=n_clusters)
    adata.obs["Sample Cluster"] = ("Cluster " + clusters.astype(str)).reindex(adata.obs_names)


def composition(adata, attributes, by="Sample Cluster"):
    # Samples of each group (`by`), counted by sample attributes.
    return pd.concat(
        {attr: pd.crosstab(adata.obs[by], adata.obs[attr]) for attr in attributes}, axis=1
    )
```

## Sound Life: All Samples
We start with all 867 Sound Life samples and all of their complete assays. We first cluster the samples, and cut the column dendrogram into its top four branches with `Matrix.cut_tree`, the programmatic counterpart of the Clustergram's dendrogram slider. Then we rank the markers of these four sample clusters, and cluster again with the RANK slider.

```python
SOUND_LIFE_COL_ATTR = ["Age Group", "Sex", "CMV", "Visit", "Batch", "Age"]

sound_life_complete = complete_assays(sound_life)
add_sample_clusters(
    sound_life_complete,
    olink_matrix(sound_life_complete, "sound_life_all", SOUND_LIFE_COL_ATTR),
    n_clusters=4,
)
rank_markers(sound_life_complete, "Sample Cluster")
mat_all = olink_matrix(
    sound_life_complete, "sound_life_all", ["Sample Cluster", *SOUND_LIFE_COL_ATTR]
)
cgm_all = dega.viz.Clustergram(matrix=mat_all, width=550, height=550)
sound_life_complete
```

```text
AnnData object with n_obs × n_vars = 867 × 1433
    obs: 'Sample Kit', 'Donor', 'Cohort', 'Age Group', 'Sex', 'Age', 'Race', 'Ethnicity', 'CMV', 'Visit', 'Days Since First Visit', 'Batch', 'Sample Cluster'
    var: 'Panel', 'UniProt', 'Below LOD'
    uns: 'rank_genes_groups'
```

```python
cgm_all
```

*Output: an interactive widget, shown on the notebook's page.*

### What Drives the Sample Clusters?
To check which attributes the samples cluster by, we count the samples of each age group, sex, and batch in each sample cluster:

```python
composition(sound_life_complete, ["Age Group", "Sex", "Batch"])
```

```text
                 Age Group                Sex               Batch  \
               Older Adult Young Adult Female Male Batch 20201752   
Sample Cluster                                                      
Cluster 1              169          64    138   95             13   
Cluster 2              117           0     68   49             13   
Cluster 3              115         332    285  162            126   
Cluster 4               49          21      0   70              4   

                                                                           \
               Batch 20211036 Batch 20211037 Batch 20212223 Batch Q-02017   
Sample Cluster                                                              
Cluster 1                  55             60             33            33   
Cluster 2                  34             23              8            15   
Cluster 3                  65             97             46            46   
Cluster 4                  22             17              5             8   

                              
               Batch Q-04064  
Sample Cluster                
Cluster 1                 39  
Cluster 2                 24  
Cluster 3                 67  
Cluster 4                 14
```

The sample clusters follow age and sex. Cluster 2 holds only older adults (117 samples from 12 donors), cluster 4 only men (70 samples from 8 donors), and cluster 3 mostly young adults (332 of its 447 samples). None of the clusters is a single batch or visit. The clusters are groups of donors rather than groups of visits, which we check below.

The top markers of each sample cluster, which the RANK slider keeps:

```python
top_markers(sound_life_complete)
```

```text
  Cluster 1 Cluster 2 Cluster 3 Cluster 4
0     PDGFB     EDA2R      CTSV    LILRB2
1  SERPINE1    SCARB2      NCAN     SSC4D
2      DAG1    TGFBR2   IL18RAP    WFDC12
3     HBEGF  TNFRSF19    ADGRG2     PROK1
4      CCN2     WFDC2    COL4A1     LAMP3
5     VEGFA       OGN       RET   CD200R1
6     PDGFA      SNCG     NCAM2    PCDH17
7     VEGFC     FSTL3       GAL      MSMB
8       LAT    IGFBP6    IGFBP1     CDCP1
9      ARSB  TNFRSF1A     APLP1      LAG3
```

* Cluster 2 (older adults) is marked by EDA2R, SCARB2, and WFDC2, which are also among the proteins most correlated with age in the Immunobiology of Aging cohort below.
* Cluster 3 (mostly young adults) is marked by CTSV, which decreases with age in that cohort.
* Cluster 4 (men) includes MSMB, a protein secreted by the prostate.
* Cluster 1 is marked by growth factors that platelets store and release, such as PDGFB, PDGFA, VEGFA, and SERPINE1 (PAI-1). Platelets can release them during blood draw and plasma processing, so this cluster may reflect sample handling as well as biology.

Moving the RANK slider to 1 or 2 markers per cluster shows these proteins on their own, and the higher stops add the next strongest markers of each cluster.

### Samples Cluster by Donor
Every donor contributes up to ten samples, so we can also ask how often a sample's most similar sample comes from the same donor. Below, we find each sample's nearest neighbor by the Pearson correlation of its Z-scored assays (the same assays as the Clustergram), and count how often the pair shares a donor, an Olink batch, a visit, an age group, or a sex. Since the nearest sample usually comes from the same donor, we also find each sample's nearest sample among the other donors' samples, and compare both with a random pair of samples from different donors.

```python
def nearest_neighbor_agreement(mat, attributes):
    # How often each sample's most correlated sample shares an attribute: among all samples, among
    # other donors' samples, and for a random pair of samples from different donors.
    meta = mat.meta_col.loc[mat.data.columns]
    corr = np.corrcoef(mat.data.T.to_numpy())
    np.fill_diagonal(corr, -np.inf)
    donor = meta["Donor"].to_numpy()
    same_donor = donor[:, None] == donor[None, :]
    nearest = corr.argmax(axis=1)
    nearest_other_donor = np.where(same_donor, -np.inf, corr).argmax(axis=1)
    rows = {}
    for attr in attributes:
        values = meta[attr].to_numpy()
        rows[attr] = {
            "nearest sample": (values[nearest] == values).mean(),
            "nearest other-donor sample": (values[nearest_other_donor] == values).mean(),
            "random other-donor pair": (values[:, None] == values[None, :])[~same_donor].mean(),
        }
    return pd.DataFrame(rows).T.round(3)


nearest_neighbor_agreement(mat_all, ["Donor", "Batch", "Visit", "Age Group", "Sex"])
```

```text
           nearest sample  nearest other-donor sample  random other-donor pair
Donor               0.986                       0.000                    0.000
Batch               0.744                       0.621                    0.176
Visit               0.001                       0.174                    0.095
Age Group           0.994                       0.832                    0.495
Sex                 0.995                       0.822                    0.503
```

For 98.6% of the samples, the most correlated sample comes from the same donor, while about 1% of random pairs of samples share a donor. Each donor has a plasma protein profile that stays stable over about a year and a half of visits, and the differences between people outweigh the changes between visits. This is why the Clustergram's column dendrogram is made of small branches of samples from single donors.

Among the other donors' samples, the nearest sample shares the age group (83% versus 50% for random pairs) and the sex (82% versus 50%) more often than chance. It also shares the Olink batch 62% of the time, versus 18% for random pairs, so some batch structure remains after the batch normalization. It is weaker than donor identity, and the top branches above are not batches, but it is worth checking the Batch row of a Clustergram before reading a group of samples as biology. Batch is also partly confounded with visit: most Flu Year 2 and Flu Year 3 samples were run in the two `Q-` batches, and most Flu Year 1 samples in the other four.

```python
pd.crosstab(sound_life.obs["Visit"], sound_life.obs["Batch"])
```

```text
Batch                    Batch 20201752  Batch 20211036  Batch 20211037  \
Visit                                                                     
Flu Year 1 Day 0                     35              26              27   
Flu Year 1 Day 7                     29              27              32   
Flu Year 1 Day 90                    16              29              40   
Flu Year 1 Stand-Alone                0               1              12   
Flu Year 2 Day 0                      6               1               9   
Flu Year 2 Day 7                      4               1              11   
Flu Year 2 Day 90                     0               2              14   
Flu Year 2 Stand-Alone                3               4              12   
Flu Year 3 Stand-Alone                0               0               0   
Immune Variation Day 0               22              36              21   
Immune Variation Day 7               22              39              18   
Immune Variation Day 90              19              10               1   

Batch                    Batch 20212223  Batch Q-02017  Batch Q-04064  
Visit                                                                  
Flu Year 1 Day 0                      4              0              0  
Flu Year 1 Day 7                      4              0              0  
Flu Year 1 Day 90                     4              0              0  
Flu Year 1 Stand-Alone                1              0              0  
Flu Year 2 Day 0                      6             49             13  
Flu Year 2 Day 7                      0             27             40  
Flu Year 2 Day 90                     0             25             41  
Flu Year 2 Stand-Alone                3              0              0  
Flu Year 3 Stand-Alone                5              1             41  
Immune Variation Day 0                9              0              1  
Immune Variation Day 7                9              0              1  
Immune Variat
... (29 lines in all)
```

So differences between Flu Year 1 and Flu Year 2 samples can come from batch as well as biology. The Day 0 and Day 7 samples of a flu year mostly share batches, which makes the vaccine response below less sensitive to batch.

## Sound Life: One Sample per Donor
To compare donors without their repeated samples, we keep a single visit, Flu Year 1 Day 0 (before the first flu vaccination in the study), and cluster all of its complete assays. This time we rank the markers of the two age groups, so the RANK slider narrows the Clustergram to the assays that differ most between young and older adults. We also cut the column dendrogram into three sample clusters, to see how well the clustering recovers the age groups.

```python
BASELINE_COL_ATTR = ["Age Group", "Sex", "CMV", "Batch", "Age"]

baseline = complete_assays(sound_life[sound_life.obs["Visit"] == "Flu Year 1 Day 0"])
add_sample_clusters(
    baseline, olink_matrix(baseline, "sound_life_baseline", BASELINE_COL_ATTR), n_clusters=3
)
rank_markers(baseline, "Age Group")
mat_baseline = olink_matrix(baseline, "sound_life_baseline", [*BASELINE_COL_ATTR, "Sample Cluster"])
cgm_baseline = dega.viz.Clustergram(matrix=mat_baseline, width=550, height=550)
```

```python
cgm_baseline
```

*Output: an interactive widget, shown on the notebook's page.*

```python
composition(baseline, ["Age Group", "Sex", "Batch"])
```

```text
                 Age Group                Sex               Batch  \
               Older Adult Young Adult Female Male Batch 20201752   
Sample Cluster                                                      
Cluster 1               10          24     14   20             20   
Cluster 2               25           6     22    9             10   
Cluster 3               10          17     15   12              5   

                                                             
               Batch 20211036 Batch 20211037 Batch 20212223  
Sample Cluster                                               
Cluster 1                   7              7              0  
Cluster 2                  10              8              3  
Cluster 3                   9             12              1
```

With one sample per donor, the sample clusters lean toward an age group: 24 of the 34 donors in cluster 1 are young adults, and 25 of the 31 donors in cluster 2 are older adults, most of them women. The top markers of each age group:

```python
top_markers(baseline)
```

```text
  Older Adult Young Adult
0      CXCL17        CTSV
1       LTBP2         RET
2       EDA2R        PAEP
3       WNT9A        CD1C
4      SCARF2         CR2
5       GDF15        NCAN
6       WFDC2         PRL
7        SOST      COL9A1
8       ACTA2        NTF4
9       CDCP1       CBLN4
```

The proteins that mark the older adults, such as CXCL17, LTBP2, EDA2R, and GDF15, are clearer than those that mark the young adults, led by CTSV and RET. With two groups, the markers of one group are the proteins that are lower in the other, so the RANK slider shows the proteins that differ most between the age groups in both directions. We come back to them after looking at age in the Immunobiology of Aging cohort.

## Sound Life: Response to Flu Vaccination
Since NPX values are on a log2 scale, the difference between a donor's Day 7 and Day 0 samples is the log2 fold change of each protein in the week after vaccination. Below, we compute these changes for the donors with both samples in Flu Year 1, and cluster the changes of all of the complete assays. We keep the changes as they are instead of Z-scoring them, so red means a protein went up after vaccination and blue means it went down.

A donor's two samples were not always run in the same Olink batch, and a residual batch difference would look like a change in protein levels, so we color the donors by whether their two samples share a batch. We rank the markers of the two age groups again, so the RANK slider narrows the Clustergram to the changes that differ most between young and older adults.

```python
def paired_change(adata, before, after):
    # log2 fold change from each donor's `before` sample to their `after` sample.
    samples = adata.obs.reset_index(names="Sample").pivot(
        index="Donor", columns="Visit", values="Sample"
    )
    samples = samples[[before, after]].dropna()
    change = adata[samples[after]].X - adata[samples[before]].X
    obs = adata.obs.loc[samples[before]].set_index("Donor", drop=False)
    obs.index.name = None
    same_batch = adata.obs.loc[samples[after], "Batch"].to_numpy() == obs["Batch"].to_numpy()
    obs["Day 7 Batch"] = np.where(same_batch, "Same batch", "Different batches")
    return ad.AnnData(change, obs=obs, var=adata.var)


flu_change = complete_assays(paired_change(sound_life, "Flu Year 1 Day 0", "Flu Year 1 Day 7"))
rank_markers(flu_change, "Age Group")
mat_flu = olink_matrix(
    flu_change,
    "sound_life_flu_change",
    ["Age Group", "Sex", "CMV", "Day 7 Batch", "Age"],
    zscore=False,
)
cgm_flu = dega.viz.Clustergram(matrix=mat_flu, width=550, height=550)
flu_change.obs["Day 7 Batch"].value_counts()
```

```text
Day 7 Batch
Same batch           84
Different batches     8
Name: count, dtype: int64
```

```python
cgm_flu
```

*Output: an interactive widget, shown on the notebook's page.*

The proteins that change most consistently across donors, by a one-sample t-test of the changes against zero, with Benjamini-Hochberg adjusted p-values (`q`). The last column repeats the mean change in the donors whose two samples were run in the same batch:

```python
def change_summary(change):
    values = change.to_df()
    values = values.loc[:, values.notna().all()]
    test = stats.ttest_1samp(values, 0)
    summary = pd.DataFrame(
        {
            "mean log2 change": values.mean(),
            "donors up": (values > 0).mean(),
            "p": test.pvalue,
            "q": stats.false_discovery_control(test.pvalue),
            "Panel": change.var.loc[values.columns, "Panel"],
        }
    )
    return summary.sort_values("p")


flu_summary = change_summary(flu_change)
same_batch = change_summary(flu_change[flu_change.obs["Day 7 Batch"] == "Same batch"])
flu_summary["mean log2 change (same batch)"] = same_batch["mean log2 change"]
flu_summary.head(15).round(
    {"mean log2 change": 3, "donors up": 2, "mean log2 change (same batch)": 3}
)
```

```text
           mean log2 change  donors up             p         q  \
S100A12               0.650       0.78  7.159336e-10  0.000001   
TNFRSF13B             0.144       0.68  3.450760e-06  0.002320   
MYOC                  0.192       0.71  4.806789e-06  0.002320   
TNFRSF8               0.180       0.64  6.948359e-06  0.002515   
FCRL2                 0.084       0.66  2.273221e-05  0.006583   
TNFSF13B             -0.103       0.32  5.216569e-05  0.012589   
ICAM4                -0.114       0.25  6.716342e-05  0.013893   
MMP7                  0.127       0.71  1.445016e-04  0.026155   
CD22                  0.054       0.64  3.934666e-04  0.063304   
EPO                   0.224       0.66  5.179110e-04  0.074994   
L1CAM                -0.070       0.38  6.013906e-04  0.079165   
CXCL8                 0.121       0.58  6.734219e-04  0.081260   
CD27                  0.100       0.59  8.581672e-04  0.088085   
DPEP2                -0.101       0.38  8.927626e-04  0.088085   
TIMD4                -0.077       0.34  9.124874e-04  0.088085   

                     Panel  mean log2 change (same batch)  
S100A12           Oncology                          0.636  
TNFRSF13B     Inflammation                          0.157  
MYOC             Neurology                          0.208  
TNFRSF8          Neurology                          0.195  
FCRL2         Inflammation                          0.093  
TNFSF13B   Cardiometabolic                         -0.086  
ICAM4         Inflammation                         -0.114  
MMP7       Cardiometabolic                          0.131  
CD22          Inflammation                          0.060  
EPO           Inflammation                          0.242  
L1CAM             Oncology                         -0.073  
CXCL8      Multiple panels                          0.114  
... (33 lines in all)
```

The protein that changes most one week after vaccination is S100A12, a protein released by neutrophils and monocytes, which goes up in 78% of the donors (a mean log2 change of 0.65, about 1.6 fold), more in young adults than in older adults:

```python
flu_change.to_df()["S100A12"].groupby(flu_change.obs["Age Group"]).describe().round(2)
```

```text
             count  mean   std   min   25%   50%   75%   max
Age Group                                                   
Older Adult   45.0   0.5  1.01 -3.49 -0.10  0.54  1.00  2.27
Young Adult   47.0   0.8  0.78 -1.56  0.44  0.86  1.17  2.60
```

Several of the other proteins that go up are B cell surface proteins, TACI (`TNFRSF13B`), FCRL2, CD22, and CD27 (q below 0.1), consistent with the wave of antibody-secreting plasmablasts in the blood about a week after flu vaccination, while BAFF (`TNFSF13B`), a B cell survival factor, goes down slightly. The changes keep their size in the donors whose two samples share a batch. They are small compared with the differences between donors, so each donor's column in the Clustergram above mostly shows changes of their own.

The markers of the age groups, which the RANK slider keeps, are the proteins whose changes are larger in one age group than in the other:

```python
top_markers(flu_change)
```

```text
  Older Adult Young Adult
0       FKBP7       TDGF1
1       BIRC2        RBP5
2       SRPK2      PLA2G7
3         CA9       SMOC2
4        WWP2        CES3
5        CPA2     ANGPTL1
6      TBC1D5      CXCL17
7       DECR1         REN
8     TNFRSF8       PTPRM
9        CD63       CCL21
```

None of these differences is significant after correcting for the number of assays (adjusted p-values of about 0.77), so the age groups' responses differ in degree, as for S100A12, rather than in which proteins change. The RANK slider still orders the assays by how much their changes differ between the age groups, but its lower stops are not a list of age-specific responses.

## Immunobiology of Aging
The Immunobiology of Aging cohort has one sample from each of 229 donors aged 40 to 89 and older, measured with the larger Olink Explore 3072 platform. Age is a continuous attribute here, so we also measure how each protein follows age with the Spearman correlation between its NPX values and the donors' ages, and add it to the rows as a numeric attribute (`Age r`).

```python
aging = load_olink(AGING_CSV)
aging.var["Age r"] = aging.to_df().corrwith(aging.obs["Age"], method="spearman")
aging
```

```text
AnnData object with n_obs × n_vars = 229 × 2856
    obs: 'Sample Kit', 'Donor', 'Cohort', 'Sex', 'Age', 'Race', 'Ethnicity', 'CMV', 'Visit', 'Days Since First Visit', 'Batch'
    var: 'Panel', 'UniProt', 'Below LOD', 'Age r'
```

```python
aging.obs[["Sex", "CMV", "Race", "Batch"]].describe()
```

```text
           Sex       CMV       Race          Batch
count      229       229        229            229
unique       2         3          7              3
top     Female  Positive  Caucasian  Batch Q-09912
freq       134       133        131             84
```

We cluster all of the assays, cut the column dendrogram into three sample clusters, and rank their markers for the RANK slider, as for Sound Life. We also link the Clustergram to an Enrich widget. Olink assays are named by the genes that encode their target proteins, so clicking a cluster in the row dendrogram sends its proteins to [Enrichr](https://maayanlab.cloud/Enrichr/), and clicking an enriched term highlights its proteins back in the Clustergram. Keep in mind that Enrichr compares a cluster to all genes, while Olink measures a selected set of mostly secreted proteins, so terms that describe the panels as a whole (e.g. cytokine signaling) can be enriched in any cluster.

```python
AGING_COL_ATTR = ["Sex", "CMV", "Race", "Batch", "Age"]
AGING_ROW_ATTR = ["Panel", "Below LOD", "Age r"]

aging_complete = complete_assays(aging)
add_sample_clusters(
    aging_complete,
    olink_matrix(aging_complete, "aging_all", AGING_COL_ATTR, row_attr=AGING_ROW_ATTR),
    n_clusters=3,
)
rank_markers(aging_complete, "Sample Cluster")
mat_aging = olink_matrix(
    aging_complete, "aging_all", ["Sample Cluster", *AGING_COL_ATTR], row_attr=AGING_ROW_ATTR
)
cgm_aging = dega.viz.Clustergram(matrix=mat_aging, width=550, height=550)
aging_enrich = dega.viz.clustergram_enrich(cgm_aging)
aging_enrich.children[1].height = 550
```

```python
aging_enrich
```

*Output: an interactive widget, shown on the notebook's page.*

```python
composition(aging_complete, ["Sex", "CMV", "Batch"]).join(
    aging_complete.obs.groupby("Sample Cluster", observed=True)["Age"]
    .mean()
    .round(1)
    .rename(("Age", "mean"))
)
```

```text
                  Sex            CMV                           Batch  \
               Female Male Equivocal Negative Positive Batch Q-09912   
Sample Cluster                                                         
Cluster 1          48   37         0       34       51            38   
Cluster 2          22   12         0       15       19            16   
Cluster 3          64   46         1       46       63            30   

                                             Age  
               Batch Q-09913 Batch Q-09914  mean  
Sample Cluster                                    
Cluster 1                 10            37  58.6  
Cluster 2                 15             3  65.2  
Cluster 3                 54            26  64.4
```

The sample clusters mix sexes and CMV status, with mean ages between 59 and 65, but they lean toward Olink batches: cluster 3 holds 54 of the 79 donors from batch Q-09913, and cluster 2 holds only 3 donors from batch Q-09914. The markers of the clusters show what separates them:

```python
top_markers(aging_complete)
```

```text
  Cluster 1 Cluster 2 Cluster 3
0    SORBS1      ASPN     THTPA
1       MAG     GPNMB   TPD52L2
2    DIPK1C     CCL21     DCTN1
3   CYP24A1      LAYN     ACYP1
4      COQ7      NRP1     PEBP1
5      FBN2     CNTN4     DTYMK
6     PPM1B    SCARF2    STAMBP
7       ZP4      LRP1      TBCA
8   SLC34A3      CDH1       DBI
9    AMDHD2      MCAM     MED18
```

* Cluster 3 is marked by intracellular proteins, such as THTPA, TPD52L2, DCTN1, PEBP1, and TBCA, which can enter plasma from cells that break during sample handling. Together with its lean toward batch Q-09913, this cluster looks technical rather than biological.
* Cluster 2, the oldest on average, is marked by ASPN, GPNMB, CCL21, and SCARF2, which goes up with age in both cohorts.
* Cluster 1 has no strong markers of its own (the best adjusted p-value is about 0.06). It is set apart by lower levels of cluster 3's intracellular proteins.

Over all of the assays, the clustering in this cohort follows sample quality and batch more than age, which we look at next.

### Proteins Associated with Age
The proteins most correlated with age, with Benjamini-Hochberg adjusted p-values for the Spearman correlations:

```python
age_r = aging.var["Age r"].dropna()
n_donors = aging.n_obs
# p-values of the Spearman correlations, from the t distribution with n - 2 degrees of freedom.
t = age_r * np.sqrt((n_donors - 2) / (1 - age_r**2))
age_assoc = pd.DataFrame(
    {
        "Age r": age_r,
        "p": 2 * stats.t.sf(np.abs(t), n_donors - 2),
        "Panel": aging.var.loc[age_r.index, "Panel"],
    }
)
age_assoc["q"] = stats.false_discovery_control(age_assoc["p"])
age_assoc = age_assoc.sort_values("p")
print(
    f"{(age_assoc['q'] < 0.05).sum():,} of {len(age_assoc):,} assays correlate with age (q < 0.05)"
)
age_assoc.head(20).round({"Age r": 3})
```

```text
896 of 2,856 assays correlate with age (q < 0.05)
```

```text
           Age r             p               Panel             q
EDA2R      0.758  5.485782e-44            Oncology  1.566739e-40
GDF15      0.716  2.951608e-37     Cardiometabolic  4.214897e-34
CXCL17     0.701  3.120101e-35        Inflammation  2.970336e-32
LMOD1      0.678  3.793804e-32     Multiple panels  2.708776e-29
CDCP1      0.665  1.255972e-30           Neurology  7.174115e-28
LTBP2      0.660  4.812949e-30     Cardiometabolic  2.234817e-27
NEFL       0.660  5.477492e-30           Neurology  2.234817e-27
WFDC2      0.645  2.350376e-28            Oncology  8.390843e-26
CXCL9      0.640  7.809224e-28        Inflammation  2.478127e-25
RSPO3      0.632  6.429160e-27            Oncology  1.836168e-24
GFAP       0.614  4.505699e-25            Oncology  1.169843e-22
FABP3      0.605  2.949983e-24  Cardiometabolic_II  7.020960e-22
ACTA2      0.603  4.376227e-24     Cardiometabolic  9.614234e-22
CCDC80     0.594  3.469253e-23     Cardiometabolic  7.077277e-21
TNFRSF10B  0.591  5.375217e-23           Neurology  1.023441e-20
MLN        0.590  7.011264e-23        Inflammation  1.251511e-20
SCARB2     0.586  1.701769e-22           Neurology  2.858972e-20
RBFOX3     0.584  2.341039e-22        Neurology_II  3.714448e-20
CTSV      -0.573  2.028305e-21            Oncology  3.048862e-19
TREM2      0.568  5.723308e-21        Inflammation  8.172884e-19
```

Most of the strongest age associations are increases with age, led by EDA2R, GDF15, and CXCL17. Among the top 20, only CTSV decreases.

To focus on age, we cluster the 200 assays most correlated with age, increasing or decreasing:

```python
age_assays = age_assoc.index[:200]
mat_age = olink_matrix(
    complete_assays(aging[:, age_assays]),
    "aging_age_associated",
    AGING_COL_ATTR,
    row_attr=AGING_ROW_ATTR,
)
cgm_age = dega.viz.Clustergram(matrix=mat_age, width=550, height=550)
age_enrich = dega.viz.clustergram_enrich(cgm_age)
age_enrich.children[1].height = 550
```

```python
age_enrich
```

*Output: an interactive widget, shown on the notebook's page.*

With the age-associated proteins, the top split of the column dendrogram separates the donors by age:

```python
branches = mat_age.cut_tree(axis="col", n_clusters=2)
mat_age.meta_col.loc[branches.index, "Age"].groupby(branches).describe().round(1)
```

```text
         count  mean   std   min   25%   50%   75%   max
cluster                                                 
1        113.0  55.2  10.2  40.0  48.0  53.0  61.0  78.0
2        116.0  69.4  14.0  42.0  56.8  73.0  81.0  89.0
```

### Age in Sound Life
Sound Life compares two age groups instead of a range of ages. Do its young and older adults differ in the same proteins? Below, we compare the two age groups at Flu Year 1 Day 0 with Welch's t-test, and add each protein's age correlation in the Immunobiology of Aging cohort (`Aging Age r`).

```python
values = baseline.to_df()
values = values.loc[:, values.notna().all()]
older = (baseline.obs["Age Group"] == "Older Adult").to_numpy()
test = stats.ttest_ind(values[older], values[~older], equal_var=False)
age_groups = pd.DataFrame(
    {
        "older - young": values[older].mean() - values[~older].mean(),
        "p": test.pvalue,
        "q": stats.false_discovery_control(test.pvalue),
        "Aging Age r": aging.var["Age r"].reindex(values.columns),
    }
).sort_values("p")

significant = age_groups[(age_groups["q"] < 0.05) & age_groups["Aging Age r"].notna()]
same_direction = (
    np.sign(significant["older - young"]) == np.sign(significant["Aging Age r"])
).mean()
print(
    f"{(age_groups['q'] < 0.05).sum()} assays differ between the age groups (q < 0.05). "
    f"{same_direction:.0%} of the {len(significant)} also measured in the Immunobiology of Aging "
    "cohort differ in the direction of their age correlation there."
)
age_groups.head(15).round({"older - young": 3, "Aging Age r": 3})
```

```text
314 assays differ between the age groups (q < 0.05). 97% of the 310 also measured in the Immunobiology of Aging cohort differ in the direction of their age correlation there.
```

```text
        older - young             p             q  Aging Age r
CXCL17          1.154  9.156749e-23  1.325897e-19        0.701
LTBP2           0.718  1.153395e-18  8.350578e-16        0.660
EDA2R           0.788  3.991613e-17  1.926618e-14        0.758
WNT9A           0.564  9.297527e-16  3.365705e-13        0.526
SCARF2          0.621  9.236151e-15  2.674789e-12        0.563
GDF15           0.637  2.050880e-13  4.949458e-11        0.716
SOST            0.699  8.850541e-13  1.830798e-10        0.305
ACTA2           0.612  5.327114e-12  9.642077e-10        0.603
WFDC2           0.505  1.917560e-11  3.085141e-09        0.645
CTSV           -0.733  2.164670e-11  3.134442e-09       -0.573
NEFL            0.793  2.167832e-10  2.853655e-08        0.660
F3              0.421  5.255705e-10  6.341885e-08        0.327
MLN             1.146  1.812526e-09  2.018875e-07        0.590
CGA             1.527  2.049878e-09  2.120160e-07          NaN
DPT             0.358  2.856088e-09  2.757077e-07        0.491
```

The two cohorts agree. The proteins that differ most between Sound Life's age groups, such as CXCL17, LTBP2, EDA2R, and GDF15, are also among the proteins most correlated with age in the Immunobiology of Aging cohort, and nearly all of the differences go in the direction of the age correlations.

## Next Steps
* Link the Olink data to the Sound Life pseudobulk single-cell RNA-seq data (`sound-life_AIFI_L3_pseudobulk.h5ad`), which shares the sample kit IDs, to see which cell types express the genes that encode the plasma proteins, and whether protein levels follow their RNA across samples.
* Measure how stable each protein is within donors across Sound Life visits, and look for proteins that change between Flu Year 1 and Flu Year 2 beyond the batch differences.

## References
* Gong Q, Sharma M, Kuan EL, Glass MC, Chander A, Singh M, et al. (2025). Longitudinal Multi-omic Immune Profiling Reveals Age-Related Immune Cell Dynamics in Healthy Adults. Nature. [https://doi.org/10.1038/s41586-025-09686-5](https://doi.org/10.1038/s41586-025-09686-5)
* Gustafson CE, Skene PJ, Goldrath AW, Li X-J, Torgerson TR, Becker LA, et al. Longitudinal Dynamics of Health and Age. Human Immune System Explorer. [https://doi.org/10.57785/bn17-3h16](https://doi.org/10.57785/bn17-3h16)
