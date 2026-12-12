"""Data for the Atera kidney storyboard (figures/storyboards/kidney.yaml): Fig 2, Clerk.

Writes, under figures/build/kidney/:

- ``data/conversation.json``: the Clerk case the figure shows (saved by the session
  notebook ``notebooks/clerk/Clerk_Atera_Kidney_Figure.ipynb`` into
  ``notebooks/clerk/clerk_files/atera_kidney_figure``), read by the capture page as
  the gallery page reads a case;
- ``data/expression.zarr`` and ``data/nhood_enrichment.zarr``: the Clustergram's two
  matrices (built once by ``Clerk_Atera_Kidney_Spaces.ipynb``);
- ``data/facts.json``: the numbers the text quotes, computed from the data;
- ``assets/``: the Celldega, Scanpy and Squidpy logos (the latter from the projects'
  repositories).

    python figures/tools/prepare_kidney.py
"""

from __future__ import annotations

import json
from pathlib import Path
import shutil
from urllib.request import urlopen

import pandas as pd


REPO = Path(__file__).resolve().parents[2]
SAMPLE = "Atera_v1_WTA_Kidney_non_diseased_FFPE"
SOURCE = REPO / "notebooks/data/atera_data" / SAMPLE
BASE_URL = (
    "https://raw.githubusercontent.com/broadinstitute/Celldega_Atera_v1_WTA_Kidney_non_diseased_FFPE/"
    "3a46ab4db67821eef3b8ff8d1c3704fb7b3bb48f"
)
CASE = REPO / "notebooks/clerk/clerk_files/atera_kidney_figure"
BUILD = REPO / "figures/build/kidney"
OUT = BUILD / "data"

LOGOS = {
    "scanpy.png": "https://raw.githubusercontent.com/scverse/scanpy/main/docs/_static/img/Scanpy_Logo_RGB.png",
    "squidpy.png": "https://raw.githubusercontent.com/scverse/squidpy/main/docs/_static/img/squidpy_horizontal.png",
}


def fetch_logos(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    for name, url in LOGOS.items():
        if not (out / name).exists():
            with urlopen(url, timeout=30) as response:
                (out / name).write_bytes(response.read())
    mark = REPO / "docs/assets/img/Celldega_LOGO_Full_Color_Logo_Mark.svg"
    shutil.copyfile(mark, out / "celldega_mark.svg")


def copy_store(source: Path, target: Path) -> None:
    shutil.rmtree(target, ignore_errors=True)
    shutil.copytree(source, target)


def main() -> None:
    import anndata as ad

    import celldega as dega

    OUT.mkdir(parents=True, exist_ok=True)
    fetch_logos(BUILD / "assets")

    # The session's latest save (Clerk's Save keeps earlier files as
    # conversation-2.json, -3.json, ...).
    saved = sorted(
        (CASE / "conversations").glob("conversation*.json"), key=lambda p: p.stat().st_mtime
    )
    if not saved:
        raise SystemExit(f"No saved Clerk case in {CASE}: run the session notebook first.")
    shutil.copyfile(saved[-1], OUT / "conversation.json")
    case = json.loads(saved[-1].read_text())
    copy_store(SOURCE / "kidney_leiden_expression.zarr", OUT / "expression.zarr")
    copy_store(SOURCE / "kidney_leiden_nhood_enrichment.zarr", OUT / "nhood_enrichment.zarr")

    # Clerk's labels (the Clustergram's column categories in the case).
    columns = (case.get("annotations") or {}).get("manual_cat", {}).get("col", {})
    attribute = next(iter(columns), None)
    labels = columns[attribute]["values"] if attribute else {}
    colors = columns[attribute]["colors"] if attribute else {}

    # Neighborhood enrichment: the most enriched pairs of clusters.
    nhood = dega.clust.Matrix.read_zarr(OUT / "nhood_enrichment.zarr")
    z = nhood.data.astype(float)
    names = [str(n) for n in z.index]
    pairs = sorted(
        (
            (names[i], names[j], float(z.iat[i, j]))
            for i in range(len(names))
            for j in range(i + 1, len(names))
        ),
        key=lambda pair: -pair[2],
    )

    # Cluster 16's top ranked markers (for the Enrich thumbnail).
    expression = dega.clust.Matrix.read_zarr(OUT / "expression.zarr")
    markers = expression._marker_groups()
    fraction = expression.size_matrix
    nphs2_fraction = {
        cluster: round(float(fraction.loc["NPHS2", cluster]), 2)
        for cluster in ("16", "20", "5", "13", "25")
        if cluster in fraction.columns
    }

    cells = ad.read_h5ad(SOURCE / "kidney_cells_markers_graph.h5ad")
    clusters = cells.obs["cluster"].astype(str)

    # Podocyte transcripts in endothelial cells against their podocyte neighbors
    # (the case's spatial graph: Delaunay edges under 25 um), per endothelial
    # cluster: spillover rises with contact.
    import numpy as np

    counts = pd.read_parquet(f"{BASE_URL}/cbg/NPHS2.parquet")
    nphs2 = np.zeros(cells.n_obs)
    nphs2[counts.index.to_numpy()] = counts.iloc[:, 0].to_numpy()
    graph = cells.obsp["spatial_connectivities"].tocsr().copy()
    graph.data[:] = 1
    named = clusters.to_numpy()
    podocyte_neighbors = np.asarray(graph @ (named == "16").astype(float)).ravel()
    spillover = {}
    for cluster in ("20", "13", "25"):
        member = named == cluster
        k, x = podocyte_neighbors[member], nphs2[member]
        groups = {"0": k == 0, "1": k == 1, "2": k == 2, "3+": k >= 3}
        spillover[cluster] = {
            "touching_podocytes": round(float(np.mean(k >= 1)), 3),
            "by_podocyte_neighbors": {
                name: {"n": int(sel.sum()), "nphs2_detected": round(float(np.mean(x[sel] >= 1)), 3)}
                for name, sel in groups.items()
                if sel.sum()
            },
        }
    outside = ~np.isin(named, ["16", "20", "5"])
    spillover["outside_glomerulus_nphs2_detected"] = round(float(np.mean(nphs2[outside] >= 1)), 4)
    facts = {
        "n_cells": int(clusters.ne("nan").sum()),
        "n_clusters": len(names),
        "n_genes": 18049,
        "top_pairs": [{"a": a, "b": b, "z": round(v)} for a, b, v in pairs[:12]],
        "cluster_16_markers": markers.get("16", [])[:25],
        "case_manual_cat": (case.get("annotations") or {}).get("manual_cat")
        or case.get("clustergram_categories"),
        "spillover": spillover,
        "nphs2_fraction": nphs2_fraction,
        "nphs2_16": f"{nphs2_fraction.get('16', 0):.0%} of cells",
        "nphs2_20": f"{nphs2_fraction.get('20', 0):.0%} of cells",
        # The case's cell types on columns only (for small cropped Clustergrams,
        # whose row labels have no room for categories).
        "case_col_cat": {
            "col": ((case.get("annotations") or {}).get("manual_cat") or {}).get("col", {})
        },
        "labels": labels,
        "label_colors": colors,
        "case_model": case.get("model"),
        "case_effort": case.get("effort"),
        "n_messages": len(case.get("messages", [])),
    }
    (OUT / "facts.json").write_text(json.dumps(facts, indent=2))
    print(json.dumps({k: facts[k] for k in ("n_cells", "n_clusters", "top_pairs")}, indent=1))


if __name__ == "__main__":
    main()
