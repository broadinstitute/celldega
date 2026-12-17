"""Capture the card image of each example notebook from the built docs site.

The Example Notebooks page shows one image per notebook. Each is a screenshot
of one of the notebook's outputs (a widget or a figure) on its built docs page,
which renders from the widget state saved in the notebook, with no kernel.

    mkdocs build -d /tmp/site
    python -m http.server 8791 -d /tmp/site &
    python scripts/docs_screenshots/example_cards.py --list   # what each notebook shows
    python scripts/docs_screenshots/example_cards.py          # write the images
    python scripts/docs_screenshots/example_cards.py Scanpy_Chromium   # only this one

``CARDS`` names, for each notebook, which output to capture: its position among
the page's outputs that hold a canvas or an image (0 is the first, -1 the last).
``--list`` saves every candidate to ``--candidates`` so one can be chosen by eye,
and writes no card; ``--candidates <dir>`` alone writes the cards and the
candidates in one pass. Images are written to
``docs/assets/img/examples/<notebook>.webp``. ``COPIES`` names the notebooks
whose card copies an existing docs image instead (recipes that draw nothing).

Needs ``playwright`` (with Chrome) and ``pillow``.
"""

from __future__ import annotations

import argparse
import io
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright


REPO = Path(__file__).resolve().parents[2]
OUT = REPO / "docs" / "assets" / "img" / "examples"

#: notebook (path under docs/examples, without .ipynb) -> the output to capture,
#: and optionally seconds to wait for its data (default 25).
CARDS: dict[str, dict] = {
    "tutorial_notebooks/Atera_Kidney_Landscape-Clustergram": {"output": 0},
    "tutorial_notebooks/Atera_Brain_Hippocampus_Landscape-Matrix": {"output": -1},
    "tutorial_notebooks/Atera_Breast_Cancer_Landscape-Matrix": {"output": -1},
    "tutorial_notebooks/Atera_Colorectal_Cancer_Landscape-Matrix": {"output": -1},
    "tutorial_notebooks/Atera_Breast_Cancer_Landscape-Clustergram": {"output": -1},
    "tutorial_notebooks/Atera_Breast_Cancer_Neighborhood_Exploration": {"output": 0},
    "tutorial_notebooks/Visium_HD_Human_CRC_Landscape-Clustergram-Enrich": {"output": 3},
    "tutorial_notebooks/Scanpy-Squidpy_Xenium_Pancreas": {"output": -1},
    "tutorial_notebooks/Xenium_HCRC_Cohort_Landscape-Clustergram-Enrich": {"output": -1},
    "tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Align": {"output": -1},
    "tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Viz": {"output": -1},
    "tutorial_notebooks/Scanpy_Chromium": {"output": 0},
    "tutorial_notebooks/Tabula_Sapiens_Landscape-Clustergram-Enrich": {"output": 1, "wait": 50},
    "brief_notebooks/Landscape_View_Xenium": {"output": 0},
    "brief_notebooks/Landscape_Local_Server": {"output": 0},
    "brief_notebooks/Atera_Kidney_Yearbook_Review": {"output": -1},
    "brief_notebooks/Atera_Kidney_Low_Quality_Review": {"output": -1},
    "brief_notebooks/Atera_Kidney_Ectopic_Expression_Review": {"output": -1},
    "brief_notebooks/Atera_Kidney_Clerk_Case": {"output": -1},
    "brief_notebooks/Landscape-3D_thick_MERFISH": {"output": 0},
    "brief_notebooks/Landscape-Heatmap-Visium-HD": {"output": 0},
    "brief_notebooks/UMAP-Cluster_Pancreas_Xenium": {"output": -1},
    "brief_notebooks/Gradient_Neighborhood_Pancreas_Islets": {"output": -1},
    "brief_notebooks/DatasetCollection_Feature_Spaces": {"output": 0},
    "brief_notebooks/SetCollection_Compare_Clusterings": {"output": -1},
    "brief_notebooks/SetCollection_Signatures": {"output": -1},
    "brief_notebooks/NeighborhoodCollection_Hextile_Niches": {"output": -1},
}

#: Notebooks whose card is a copy of an image the docs already hold, made the
#: cards' size: a recipe that is not run for the docs draws nothing on its page.
COPIES: dict[str, str] = {
    "brief_notebooks/Atera_Pre-process": "docs/assets/img/atera_breast_default_clusters.png",
    "brief_notebooks/Atera_Pre-process_with_HE": (
        "docs/assets/img/atera_hippocampus_ff_default_clusters.png"
    ),
    # Its Landscape draws every cell in one color; the curated view says more.
    "brief_notebooks/Custom_Segmentation": "docs/assets/img/xenium_skin_after_cellpose2_curation.png",
}

#: The page's outputs that draw something: a widget (a canvas) or a figure.
FIND_OUTPUTS = """() => {
  const outputs = [...document.querySelectorAll('.jp-OutputArea-output')].filter((el) => {
    if (el.closest('.jp-OutputArea-output') !== el) return false;
    const drawn = [...el.querySelectorAll('canvas, img')].filter((d) => {
      const r = d.getBoundingClientRect();
      return r.width > 150 && r.height > 120;
    });
    return drawn.length > 0;
  });
  return outputs.map((el) => {
    // Cut the box to what is drawn, so a wide empty output area is left out:
    // the right edge of the widest thing that does not span the whole output.
    const outer = el.getBoundingClientRect();
    const boxes = [...el.querySelectorAll('*')]
      .map((d) => d.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0 && r.width < outer.width - 2);
    const drawn = boxes.length ? Math.max(...boxes.map((r) => r.right)) + 8 : outer.right;
    const right = Math.min(outer.right, drawn);
    return { x: outer.left + scrollX, y: outer.top + scrollY, width: right - outer.left, height: outer.height };
  });
}"""


def capture(page, base: str, name: str, wait: float) -> list[bytes]:
    """Open a notebook's page and return a screenshot of each drawn output."""
    page.goto(f"{base}/examples/{name}/", wait_until="load", timeout=180_000)
    page.wait_for_timeout(int(wait * 1000))
    shots = []
    for i in range(len(page.evaluate(FIND_OUTPUTS))):
        # Bring the output into view and measure it again: a widget that draws
        # late moves the outputs below it.
        boxes = page.evaluate(FIND_OUTPUTS)
        if i >= len(boxes):
            break
        page.evaluate("(y) => window.scrollTo(0, Math.max(0, y - 80))", boxes[i]["y"])
        page.wait_for_timeout(700)
        boxes = page.evaluate(FIND_OUTPUTS)
        if i >= len(boxes):
            break
        clip = {k: max(0, boxes[i][k]) for k in ("x", "y", "width", "height")}
        if clip["width"] < 50 or clip["height"] < 50:
            continue
        shots.append(page.screenshot(clip=clip, full_page=True))
    return shots


def save(png: bytes, path: Path, width: int) -> None:
    """Write a screenshot as WebP, no wider than `width`."""
    image = Image.open(io.BytesIO(png)).convert("RGB")
    if image.width > width:
        image = image.resize((width, round(image.height * width / image.width)), Image.LANCZOS)
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, "WEBP", quality=82, method=6)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("names", nargs="*", help="only notebooks whose path contains one of these")
    parser.add_argument("--base", default="http://localhost:8791", help="the built site")
    parser.add_argument("--list", action="store_true", help="save every candidate, not the cards")
    parser.add_argument("--candidates", type=Path, help="also save every candidate here")
    parser.add_argument("--width", default=900, type=int, help="the saved image's width")
    args = parser.parse_args()

    if args.list and args.candidates is None:
        args.candidates = Path("/tmp/example_card_candidates")

    def wanted(name: str) -> bool:
        return not args.names or any(s in name for s in args.names)

    chosen = {n: c for n, c in CARDS.items() if wanted(n)}
    if not args.list:
        for name, image in COPIES.items():
            if wanted(name):
                stem = name.split("/")[-1]
                save((REPO / image).read_bytes(), OUT / f"{stem}.webp", args.width)
                print(f"{stem}: a copy of {image}", flush=True)
    if not chosen:
        return
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel="chrome", args=["--use-angle=metal", "--ignore-gpu-blocklist"]
        )
        page = browser.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
        # No analytics hits from captures.
        page.route("**/g/collect*", lambda route: route.abort())
        page.route("**/googletagmanager.com/**", lambda route: route.abort())
        for name, card in chosen.items():
            shots = capture(page, args.base, name, card.get("wait", 25))
            stem = name.split("/")[-1]
            if args.candidates is not None:
                for i, png in enumerate(shots):
                    save(png, args.candidates / f"{stem}__{i}.webp", 700)
            if args.list:
                print(f"{stem}: {len(shots)} outputs", flush=True)
                continue
            if not shots:
                print(f"{stem}: nothing drawn on the page, no image written", flush=True)
                continue
            save(shots[card["output"]], OUT / f"{stem}.webp", args.width)
            print(f"{stem}: output {card['output']} of {len(shots)}", flush=True)
        browser.close()


if __name__ == "__main__":
    main()
