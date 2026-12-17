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
A card can show one widget of a linked view closer instead (``canvas``, with
``wheel``, ``drag`` and ``fit``), as the 3D CellCloud's does: beside its
Clustergram the brain is too small to read as 3D on a card. Or it can show
part of an output (``part``).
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

from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright


REPO = Path(__file__).resolve().parents[2]
OUT = REPO / "docs" / "assets" / "img" / "examples"

#: notebook (path under docs/examples, without .ipynb) -> the output to capture
#: (``output``), and optionally:
#:
#: - ``wait``: seconds to wait for its data (default 25);
#: - ``canvas``: capture this one of the output's large canvases alone (a linked
#:   view has one per widget; 0 is the first);
#: - ``wheel``: scroll by this much over it first (negative zooms in);
#: - ``drag``: then drag it by ``[dx, dy]`` pixels (orbits a CellCloud);
#: - ``fit``: crop to what is drawn on the white background, at this
#:   width / height;
#: - ``part``: capture only this part of the output, as fractions of its box
#:   (``[left, top, right, bottom]``): the top row of a grid of widgets, say.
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
    "tutorial_notebooks/Xenium_HCRC_Cohort_Hextile_Niches": {"output": 0},
    "tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Align": {"output": -1},
    # The CellCloud alone, a little closer and turned to show both hemispheres.
    "tutorial_notebooks/Broad-Allen_Dev-Mouse-Brain_E15.5_Viz": {
        "output": -1,
        "wait": 30,
        "canvas": 0,
        "wheel": -35,
        "drag": [-110, 0],
        "fit": 1.6,
    },
    "tutorial_notebooks/Scanpy_Chromium": {"output": 0},
    "tutorial_notebooks/Tabula_Sapiens_Landscape-Clustergram-Enrich": {"output": 1, "wait": 50},
    "tutorial_notebooks/Flex_CITE-seq_PBMC_Landscape-Clustergram-Enrich": {"output": 4},
    # The top row of its four Clustergrams, one per PTM type.
    "tutorial_notebooks/CST_Lung_Cancer_PTM_Clustergram-Enrich": {
        "output": 0,
        "part": [0, 0, 1, 0.5],
    },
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
    // Its large canvases (one per widget of a linked view), cut to the output.
    const canvases = [...el.querySelectorAll('canvas')]
      .map((c) => c.getBoundingClientRect())
      .filter((r) => r.width > 300 && r.height > 300)
      .map((r) => ({
        x: r.left + scrollX,
        y: r.top + scrollY,
        width: Math.min(r.right, outer.right) - r.left,
        height: Math.min(r.bottom, outer.bottom) - r.top,
      }));
    return {
      x: outer.left + scrollX, y: outer.top + scrollY, width: right - outer.left, height: outer.height, canvases,
    };
  });
}"""


def closer(page, box: dict, card: dict) -> dict:
    """Zoom and turn one widget of a linked view, and return its box to capture."""
    canvases = box.get("canvases") or []
    if card["canvas"] >= len(canvases):
        return box
    canvas = canvases[card["canvas"]]
    scroll = page.evaluate("[scrollX, scrollY]")
    x = canvas["x"] + canvas["width"] / 2 - scroll[0]
    y = canvas["y"] + canvas["height"] / 2 - scroll[1]
    page.mouse.move(x, y)
    if card.get("wheel"):
        page.mouse.wheel(0, card["wheel"])
        page.wait_for_timeout(2500)
    if card.get("drag"):
        dx, dy = card["drag"]
        page.mouse.down()
        page.mouse.move(x + dx / 2, y + dy / 2, steps=6)
        page.mouse.move(x + dx, y + dy, steps=6)
        page.mouse.up()
        page.wait_for_timeout(2500)
    return canvas


def capture(page, base: str, name: str, card: dict) -> list[bytes]:
    """Open a notebook's page and return a screenshot of each drawn output."""
    page.goto(f"{base}/examples/{name}/", wait_until="load", timeout=180_000)
    page.wait_for_timeout(int(card.get("wait", 25) * 1000))
    shots = []
    count = len(page.evaluate(FIND_OUTPUTS))
    for i in range(count):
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
        box = boxes[i]
        if "canvas" in card and i == card["output"] % count:
            box = closer(page, box, card)
        if "part" in card and i == card["output"] % count:
            left, top, right, bottom = card["part"]
            box = {
                "x": box["x"] + box["width"] * left,
                "y": box["y"] + box["height"] * top,
                "width": box["width"] * (right - left),
                "height": box["height"] * (bottom - top),
            }
        clip = {k: max(0, box[k]) for k in ("x", "y", "width", "height")}
        if clip["width"] < 50 or clip["height"] < 50:
            continue
        shots.append(page.screenshot(clip=clip, full_page=True))
    return shots


def fit(png: bytes, aspect: float, pad: float = 0.04) -> bytes:
    """Crop a screenshot to what is drawn on its white background, at `aspect`.

    A row or column counts as drawn when over 1% of it is not white, so a few
    stray cells far from the tissue do not widen the crop.
    """
    image = Image.open(io.BytesIO(png)).convert("RGB")
    white = Image.new("RGB", image.size, "white")
    ink = ImageChops.difference(image, white).convert("L").point(lambda v: 255 if v > 24 else 0)

    def span(profile: list[int]) -> tuple[int, int]:
        drawn = [i for i, v in enumerate(profile) if v > 255 * 0.01]
        return (drawn[0], drawn[-1] + 1) if drawn else (0, len(profile))

    left, right = span(list(ink.resize((image.width, 1), Image.BOX).tobytes()))
    top, bottom = span(list(ink.resize((1, image.height), Image.BOX).tobytes()))
    width = (right - left) * (1 + 2 * pad)
    height = (bottom - top) * (1 + 2 * pad)
    width, height = max(width, height * aspect), max(height, width / aspect)
    scale = min(1, image.width / width, image.height / height)
    width, height = width * scale, height * scale
    x = min(max(0, (left + right - width) / 2), image.width - width)
    y = min(max(0, (top + bottom - height) / 2), image.height - height)
    out = io.BytesIO()
    image.crop((round(x), round(y), round(x + width), round(y + height))).save(out, "PNG")
    return out.getvalue()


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
            shots = capture(page, args.base, name, card)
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
            shot = shots[card["output"]]
            if card.get("fit"):
                shot = fit(shot, card["fit"])
            save(shot, OUT / f"{stem}.webp", args.width)
            print(f"{stem}: output {card['output']} of {len(shots)}", flush=True)
        browser.close()


if __name__ == "__main__":
    main()
