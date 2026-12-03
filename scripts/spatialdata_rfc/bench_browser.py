# /// script
# requires-python = ">=3.11"
# dependencies = ["playwright>=1.40"]
# ///
"""Time Celldega's Landscape on a SpatialData store with a spatial index, in a real browser.

For each points element (the storage variants of one store) and each view, a fresh browser
(empty HTTP cache) opens a minimal page that runs the Landscape from the built bundle. The
script reads ``window.celldega_spatial_index``, which the reader stamps after each read with the
page's clock: the time from opening the page (or from a TRX click) to the transcripts and the
boundaries of the view, the level and budget chosen, and the points read and shown. It then
pans the view and back, which reads again with a warm cache.

Views are ``name:x:y:zoom``, with ``:trx`` to click TRX first (needed past close-up). ``x`` and
``y`` are display coordinates (the store's ``global`` system) and ``zoom`` is deck.gl's.

The timings cover reading, decoding and building the layers' data; deck.gl then draws on the
next frame. Headless Chrome draws with SwiftShader (software WebGL), so this times the data
path, not the GPU.

Usage, from this directory (Chrome installed; ``npm run build`` first)::

    uv run bench_browser.py --root ../../notebooks/data/spatialdata_rfc \\
        --store kidney/kidney_rfc.zarr --options cluster=azimuth_coarse \\
        --views close:28322:16570:0.8,mid:28322:16570:-1.5:trx,far:28322:16570:-5.5:trx \\
        --out ../../notebooks/data/spatialdata_rfc/bench/kidney

    # a remote store, with each request delayed as over a network
    uv run bench_browser.py --url https://huggingface.co/datasets/<repo>/resolve/main/kidney_rfc.zarr ...
    uv run bench_browser.py ... --latency-ms 50 --mbps 100
"""

from __future__ import annotations

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import threading
import time
from typing import Any

from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[2]

VIEWER = """<!doctype html>
<html><head><meta charset="utf-8"><title>Celldega on a SpatialData spatial index</title>
<style>body{margin:0;font-family:sans-serif} #viz{width:1200px}</style></head>
<body><div id="viz"></div>
<script type="module">
import celldega from './celldega.js';
const q = new URLSearchParams(location.search);
window.__ready = false;
window.__error = null;
try {
  window.__landscape = await celldega.landscape_ist(
    document.getElementById('viz'), {}, '', Number(q.get('x')), Number(q.get('y')), 0,
    Number(q.get('zoom')), q.get('store'), '', 0.25, 1200, 800, {}, [], {}, [], {}, {},
    false, 'spatial', 'default', {}, null, 0, 0, 0, 50
  );
  window.__ready = true;
} catch (e) {
  window.__error = String((e && e.stack) || e);
}
</script></body></html>
"""

_RANGE = re.compile(r"^bytes=(\d*)-(\d*)$")


class RangeHandler(SimpleHTTPRequestHandler):
    """Static files with single byte ranges and CORS, as the store needs.

    ``/viewer/`` is served from the viewer directory, everything else from the root.
    """

    def __init__(self, *args: Any, viewer: Path, **kwargs: Any) -> None:
        self.viewer = viewer
        super().__init__(*args, **kwargs)

    def translate_path(self, path: str) -> str:
        if path.startswith("/viewer/"):
            return str(self.viewer / path.split("?", 1)[0][len("/viewer/") :])
        return super().translate_path(path)

    def end_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Expose-Headers", "Content-Length, Content-Range")
        self.send_header("Accept-Ranges", "bytes")
        super().end_headers()

    def send_head(self):  # noqa: ANN201
        match = _RANGE.match(self.headers.get("Range", ""))
        path = self.translate_path(self.path)
        if not match or not os.path.isfile(path):
            return super().send_head()
        size = os.path.getsize(path)
        first, last = match.groups()
        if first == "":
            start, end = max(0, size - int(last)), size - 1
        else:
            start, end = int(first), min(size - 1, int(last)) if last else size - 1
        if start > end:
            self.send_error(416)
            return None
        f = open(path, "rb")  # noqa: SIM115 - closed by the base class after copyfile
        f.seek(start)
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(end - start + 1))
        self.end_headers()
        self._remaining = end - start + 1
        return f

    def copyfile(self, source, outputfile) -> None:  # noqa: ANN001
        remaining = getattr(self, "_remaining", None)
        if remaining is None:
            return super().copyfile(source, outputfile)
        while remaining > 0:
            chunk = source.read(min(1 << 20, remaining))
            if not chunk:
                break
            outputfile.write(chunk)
            remaining -= len(chunk)
        self._remaining = None
        return None

    def log_message(self, *args: Any) -> None:
        pass


def serve(root: Path, viewer: Path) -> tuple[ThreadingHTTPServer, int]:
    handler = partial(RangeHandler, directory=str(root), viewer=viewer)
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, server.server_address[1]


def parse_views(text: str) -> list[dict[str, Any]]:
    views = []
    for spec in text.split(","):
        name, x, y, zoom, *flags = spec.split(":")
        views.append({"name": name, "x": x, "y": y, "zoom": zoom, "trx": "trx" in flags})
    return views


def wait_for(page, kind: str, after: float, timeout_s: float = 180) -> dict[str, Any] | None:
    """The first stats of ``kind`` stamped after ``after`` (page clock), or None."""
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        stats = page.evaluate(f"window.celldega_spatial_index?.{kind} ?? null")
        if stats and stats.get("at", -1) > after:
            return stats
        page.wait_for_timeout(50)
    return None


def run_view(browser, viewer_url: str, store: str, view: dict, args, shot: Path) -> dict[str, Any]:
    context = browser.new_context(viewport={"width": 1240, "height": 860})
    page = context.new_page()
    if args.latency_ms or args.mbps:
        cdp = context.new_cdp_session(page)
        cdp.send("Network.enable")
        cdp.send(
            "Network.emulateNetworkConditions",
            {
                "offline": False,
                "latency": args.latency_ms,
                "downloadThroughput": args.mbps * 125_000 if args.mbps else -1,
                "uploadThroughput": -1,
            },
        )
    query = f"store={store.replace('#', '%23')}&x={view['x']}&y={view['y']}&zoom={view['zoom']}"
    page.goto(f"{viewer_url}?{query}")
    page.wait_for_function("window.__ready || window.__error", timeout=180_000)
    error = page.evaluate("window.__error")
    if error:
        context.close()
        return {"error": error}
    ready = page.evaluate("performance.now()")
    start = 0.0
    if view["trx"]:
        start = page.evaluate("performance.now()")
        page.get_by_text("TRX", exact=True).first.click()
    points = wait_for(page, "points", start)
    shapes = page.evaluate("window.celldega_spatial_index?.shapes ?? null")
    page.wait_for_timeout(1500)
    page.screenshot(path=str(shot))

    # Pan by a fifth of the view and back: the second read finds its rows cached.
    warm = []
    for dx in (-240, 240):
        t = page.evaluate("performance.now()")
        page.mouse.move(620, 430)
        page.mouse.down()
        page.mouse.move(620 + dx, 430, steps=8)
        page.mouse.up()
        stats = wait_for(page, "points", t, timeout_s=60)
        warm.append(None if stats is None else {**stats, "to_points_ms": stats["at"] - t})
    context.close()
    return {
        "ready_ms": round(ready),
        "to_points_ms": None if points is None else points["at"] - start,
        "points": points,
        "shapes": shapes,
        "pan": warm,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    where = ap.add_mutually_exclusive_group(required=True)
    where.add_argument("--root", type=Path, help="directory served locally, holding the store")
    where.add_argument("--url", help="URL of a remote store (only the viewer is served locally)")
    ap.add_argument("--store", help="the store, relative to --root")
    ap.add_argument("--variants", help="points elements to compare (default: those the store holds)")
    ap.add_argument("--options", default="", help="more URL options, e.g. cluster=leiden")
    ap.add_argument("--views", required=True, help="name:x:y:zoom[:trx],...")
    ap.add_argument("--bundle", type=Path, default=REPO / "src/celldega/static/celldega.js")
    ap.add_argument("--latency-ms", type=float, default=0, help="added to every request")
    ap.add_argument("--mbps", type=float, default=0, help="download bandwidth, 0 for unlimited")
    ap.add_argument("--out", type=Path, required=True)
    args = ap.parse_args()

    viewer = Path(tempfile.mkdtemp(prefix="celldega_viewer_"))
    (viewer / "index.html").write_text(VIEWER)
    shutil.copy(args.bundle, viewer / "celldega.js")
    root = args.root or viewer
    server, port = serve(root, viewer)
    base = f"http://127.0.0.1:{port}"
    store_url = args.url.rstrip("/") if args.url else f"{base}/{args.store}"

    if args.variants:
        variants = args.variants.split(",")
    elif args.root:
        meta = json.loads((args.root / args.store / "zarr.json").read_text())
        nodes = meta["consolidated_metadata"]["metadata"]
        variants = sorted(
            k.split("/")[1]
            for k, v in nodes.items()
            if k.count("/") == 1 and k.startswith("points/") and "spatial_index" in v.get("attributes", {})
        )
    else:
        ap.error("--variants is needed with --url")

    args.out.mkdir(parents=True, exist_ok=True)
    results = {
        "store": store_url,
        "options": args.options,
        "latency_ms": args.latency_ms,
        "mbps": args.mbps,
        "bundle": str(args.bundle),
        "runs": [],
    }
    with sync_playwright() as p:
        browser = p.chromium.launch(
            channel="chrome",
            headless=True,
            args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
        )
        for view in parse_views(args.views):
            for variant in variants:
                options = "&".join(o for o in (f"points={variant}", args.options) if o)
                shot = args.out / f"{view['name']}_{variant}.png"
                run = run_view(browser, f"{base}/viewer/index.html", f"{store_url}#{options}", view, args, shot)
                results["runs"].append({"view": view, "variant": variant, **run})
                pts = run.get("points") or {}
                pan = [w and w["to_points_ms"] for w in run.get("pan", [])]
                print(
                    f"{view['name']:6} {variant:22} level {pts.get('level')} read {pts.get('read')} "
                    f"shown {pts.get('shown')} reader {pts.get('ms')} ms, to points "
                    f"{run.get('to_points_ms')} ms, pans {pan}, shapes {(run.get('shapes') or {}).get('shapes')}"
                    + (f" ERROR {run['error'][:200]}" if run.get("error") else ""),
                    flush=True,
                )
        browser.close()
    server.shutdown()
    shutil.rmtree(viewer, ignore_errors=True)
    (args.out / "results.json").write_text(json.dumps(results, indent=1) + "\n")
    print(f"results in {args.out / 'results.json'}")


if __name__ == "__main__":
    main()
