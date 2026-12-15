"""Public data the browser tests' notebooks read, and code that builds their AnnData.

The DegaFiles are the docs' examples, read from GitHub, so the tests need the network.
"""

# One Xenium section of human pancreas.
PANCREAS = (
    "https://raw.githubusercontent.com/broadinstitute/celldega_Xenium_human_Pancreas_FFPE/"
    "main/Landscape_Xenium_V1_human_Pancreas_FFPE_outs_webp"
)

# Three colon cancer sections (P1, P2, P5), each DegaFiles at its name in place of
# {dataset}: a cohort.
COHORT = (
    "https://raw.githubusercontent.com/broadinstitute/"
    "celldega_Xenium_V1_Human_Colon_Cancer_{dataset}_CRC_Add_on_FFPE_outs/main/"
    "Xenium_V1_Human_Colon_Cancer_{dataset}_CRC_Add_on_FFPE_outs"
)

# A notebook cell: an AnnData of the pancreas section's cells with made-up
# analyses to compare, as the domains of three spatial-domain methods would be:
# spatial bins with jittered edges (domain_a, domain_b, domain_c), mostly agreeing,
# and their consensus "neighborhood". Then the colors that match across them, and
# how many methods dispute each cell's neighborhood.
DOMAINS = f"""
import numpy as np
import pandas as pd
import anndata as ad
import celldega as dega

PANCREAS = "{PANCREAS}"
meta = pd.read_parquet(f"{{PANCREAS}}/cell_metadata.parquet")
xy = np.vstack(meta["geometry"].to_numpy())
obs = pd.DataFrame(index=pd.Index(meta["name"].astype(str).to_numpy()))
rng = np.random.default_rng(0)
for name, size in (("a", 1500), ("b", 1700), ("c", 1300)):
    jitter = rng.normal(0, 150, xy.shape)
    gx = ((xy[:, 0] + jitter[:, 0]) // size).astype(int)
    gy = ((xy[:, 1] + jitter[:, 1]) // size).astype(int)
    obs[f"domain_{{name}}"] = pd.Categorical((gx * 10 + gy).astype(str))
bins = (xy[:, 0] // 1500).astype(int) * 10 + (xy[:, 1] // 1500).astype(int)
obs["neighborhood"] = pd.Categorical("nbhd_" + bins.astype(str))
adata = ad.AnnData(obs=obs)
METHODS = ["domain_a", "domain_b", "domain_c"]
COLUMNS = [*METHODS, "neighborhood"]

domains = dega.set.concat_sets(
    [dega.SetCollection(adata, set_col=column, name=column.removeprefix("domain_")) for column in METHODS]
)
neighborhoods = dega.SetCollection(adata, set_col="neighborhood")
dega.set.match_colors(domains, neighborhoods, adata=adata, key_added="neighborhood")
dega.set.calc_dispute(domains, neighborhoods, adata=adata)
"""
