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

``--store`` (or ``--url``) takes several stores, comma-separated, to compare them, e.g. the Parquet and
Zarr stores of split_rfc_store.py; their runs are interleaved like those of one store's points elements.

Views are ``name:x:y:zoom``, with ``:trx`` to click TRX first (needed past close-up). ``x`` and
``y`` are display coordinates (the store's ``global`` system) and ``zoom`` is deck.gl's.

The timings cover reading, decoding and building the layers' data; deck.gl then draws on the
next frame. Headless Chrome draws on the GPU (ANGLE on Metal on a Mac); the WebGL renderer used
is recorded with the results. ``--swiftshader`` draws in software instead, for machines without
a GPU: drawing hundreds of thousands of points then takes seconds per frame and blocks the page,
so the timings measure drawing, not reading.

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
from pathlib import Path
import re
import shutil
import sys
import tempfile
import threading
import time
from typing import Any
from urllib.parse import urlencode

from playwright.sync_api import TimeoutError as PlaywrightTimeoutError, sync_playwright


REPO = Path(__file__).resolve().parents[2]

SWIFTSHADER = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]

RENDERER = """() => {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return null;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
}"""

# The stats of `kind` stamped after `after`; with `quiet`, only once no newer read has been
# stamped for `quiet` ms, so the read that settles a pan is taken, not one made on the way.
STATS_AFTER = """([kind, after, quiet]) => {
  const s = window.celldega_spatial_index?.[kind];
  if (!s || !(s.at > after)) return null;
  return performance.now() - s.at >= quiet ? s : null;
}"""

# Every resource the page fetched: [path, start, end, body bytes], on the page clock.
RESOURCES = """() => performance.getEntriesByType('resource').map((e) => [
  decodeURIComponent(new URL(e.name).pathname), e.startTime, e.responseEnd, e.encodedBodySize,
])"""

VIEWER = """<!doctype html>
<html><head><meta charset="utf-8"><title>Celldega on a SpatialData spatial index</title>
<style>body{margin:0;font-family:sans-serif} #viz{width:1200px}</style>
<script>performance.setResourceTimingBufferSize(1000000);</script></head>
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

    def send_head(self):
        match = _RANGE.match(self.headers.get("Range", ""))
        path = Path(self.translate_path(self.path))
        if not match or not path.is_file():
            return super().send_head()
        size = path.stat().st_size
        first, last = match.groups()
        if first == "":
            start, end = max(0, size - int(last)), size - 1
        else:
            start, end = int(first), min(size - 1, int(last)) if last else size - 1
        if start > end:
            self.send_error(416)
            return None
        f = path.open("rb")  # closed by the base class after copyfile
        f.seek(start)
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(str(path)))
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(end - start + 1))
        self.end_headers()
        self._remaining = end - start + 1
        return f

    def copyfile(self, source, outputfile) -> None:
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


class QuietServer(ThreadingHTTPServer):
    """Does not print a traceback when the browser closes a connection mid-response."""

    daemon_threads = True

    def handle_error(self, request, client_address) -> None:
        if isinstance(sys.exc_info()[1], BrokenPipeError | ConnectionResetError):
            return
        super().handle_error(request, client_address)


def serve(root: Path, viewer: Path) -> tuple[ThreadingHTTPServer, int]:
    handler = partial(RangeHandler, directory=str(root), viewer=viewer)
    server = QuietServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, server.server_address[1]


def parse_views(text: str) -> list[dict[str, Any]]:
    views = []
    for spec in text.split(","):
        name, x, y, zoom, *flags = spec.split(":")
        views.append({"name": name, "x": x, "y": y, "zoom": zoom, "trx": "trx" in flags})
    return views


def wait_for(
    page, kind: str, after: float, timeout_s: float = 180, quiet_ms: float = 0
) -> dict[str, Any] | None:
    """The stats of ``kind`` stamped after ``after`` (page clock), or None after ``timeout_s``.

    Playwright enforces the timeout even while the page's main thread is busy.
    """
    try:
        handle = page.wait_for_function(
            STATS_AFTER, arg=[kind, after, quiet_ms], timeout=timeout_s * 1000, polling=50
        )
    except PlaywrightTimeoutError:
        return None
    return handle.json_value()


def traffic(entries: list, start: float, end: float, part: str = "") -> dict[str, int]:
    """Requests and body bytes of the resources fetched within [start, end] whose path holds ``part``."""
    hits = [e for e in entries if part in e[0] and e[1] >= start and e[2] <= end + 1]
    return {"requests": len(hits), "bytes": int(sum(e[3] for e in hits))}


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
    # The whole store URL is one parameter: its fragment holds options joined by "&".
    query = urlencode({"store": store, "x": view["x"], "y": view["y"], "zoom": view["zoom"]})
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
    # Let deck.gl draw and the boundaries arrive (they are read once, when the view opens).
    page.wait_for_timeout(1500)
    shapes = page.evaluate("window.celldega_spatial_index?.shapes ?? null")
    page.screenshot(path=str(shot))
    # What the read cost on the wire: the points element's requests, and the whole page's.
    element = f"/points/{(points or {}).get('element', '')}/"
    entries = page.evaluate(RESOURCES)
    net = (
        None
        if points is None
        else {
            "points": traffic(entries, start, points["at"], element),
            "page": traffic(entries, start, points["at"]),
        }
    )

    # Pan by a fifth of the view and back: the second read finds its rows cached. A pan is
    # timed from the press to the read that settles it.
    warm = []
    for dx in (-240, 240):
        t = page.evaluate("performance.now()")
        page.mouse.move(620, 430)
        page.mouse.down()
        page.mouse.move(620 + dx, 430, steps=4)
        page.mouse.up()
        stats = wait_for(page, "points", t, timeout_s=60, quiet_ms=1000)
        if stats is not None:
            moved = traffic(page.evaluate(RESOURCES), t, stats["at"], element)
            stats = {**stats, "to_points_ms": round(stats["at"] - t), "net": moved}
        warm.append(stats)
    context.close()
    return {
        "ready_ms": round(ready),
        "to_points_ms": None if points is None else round(points["at"] - start),
        "points": points,
        "shapes": shapes,
        "net": net,
        "pan": warm,
    }


def main() -> None:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    where = ap.add_mutually_exclusive_group(required=True)
    where.add_argument("--root", type=Path, help="directory served locally, holding the store")
    where.add_argument(
        "--url",
        help="URL of a remote store, or several comma-separated (only the viewer is served locally)",
    )
    ap.add_argument("--store", help="the store relative to --root, or several comma-separated")
    ap.add_argument(
        "--variants", help="points elements to compare (default: those the store holds)"
    )
    ap.add_argument("--options", default="", help="more URL options, e.g. cluster=leiden")
    ap.add_argument("--views", required=True, help="name:x:y:zoom[:trx],...")
    ap.add_argument("--bundle", type=Path, default=REPO / "src/celldega/static/celldega.js")
    ap.add_argument("--latency-ms", type=float, default=0, help="added to every request")
    ap.add_argument("--mbps", type=float, default=0, help="download bandwidth, 0 for unlimited")
    ap.add_argument(
        "--swiftshader", action="store_true", help="draw in software instead of on the GPU"
    )
    ap.add_argument(
        "--repeat", type=int, default=1, help="runs of each view and element, interleaved"
    )
    ap.add_argument("--out", type=Path, required=True)
    args = ap.parse_args()

    viewer = Path(tempfile.mkdtemp(prefix="celldega_viewer_"))
    (viewer / "index.html").write_text(VIEWER)
    shutil.copy(args.bundle, viewer / "celldega.js")
    root = args.root or viewer
    server, port = serve(root, viewer)
    base = f"http://127.0.0.1:{port}"
    stores = (args.url or args.store or "").split(",")
    store_urls = [s.rstrip("/") if args.url else f"{base}/{s}" for s in stores]

    def points_elements(store: str) -> list[str]:
        if args.variants:
            return args.variants.split(",")
        if not args.root:
            ap.error("--variants is needed with --url")
        meta = json.loads((args.root / store / "zarr.json").read_text())
        nodes = meta["consolidated_metadata"]["metadata"]
        return sorted(
            k.split("/")[1]
            for k, v in nodes.items()
            if k.count("/") == 1
            and k.startswith("points/")
            and "spatial_index" in v.get("attributes", {})
        )

    # (store URL, points element, label) of every run of a view
    targets = []
    for store, url in zip(stores, store_urls, strict=True):
        for variant in points_elements(store):
            label = f"{Path(store).name}/{variant}" if len(stores) > 1 else variant
            targets.append((url, variant, label))

    args.out.mkdir(parents=True, exist_ok=True)
    results = {
        "store": store_urls[0] if len(store_urls) == 1 else store_urls,
        "options": args.options,
        "latency_ms": args.latency_ms,
        "mbps": args.mbps,
        "repeat": args.repeat,
        "bundle": str(args.bundle),
        "runs": [],
    }
    with sync_playwright() as p:
        browser = p.chromium.launch(
            channel="chrome", headless=True, args=SWIFTSHADER if args.swiftshader else []
        )
        probe = browser.new_page()
        results["renderer"] = probe.evaluate(RENDERER)
        probe.close()
        print(f"WebGL renderer: {results['renderer']}", flush=True)
        # Repetitions are interleaved, so that a drift (e.g. the OS file cache warming up) is
        # shared by every element instead of falling on one.
        for rep in range(args.repeat):
            for view in parse_views(args.views):
                for store_url, variant, label in targets:
                    options = "&".join(o for o in (f"points={variant}", args.options) if o)
                    shot = args.out / f"{view['name']}_{label.replace('/', '_')}.png"
                    began = time.time()
                    run = run_view(
                        browser,
                        f"{base}/viewer/index.html",
                        f"{store_url}#{options}",
                        view,
                        args,
                        shot,
                    )
                    run["run_s"] = round(time.time() - began, 1)
                    results["runs"].append(
                        {"rep": rep, "view": view, "variant": label, "store": store_url, **run}
                    )
                    pts = run.get("points") or {}
                    pan = [w and w["to_points_ms"] for w in run.get("pan", [])]
                    print(
                        f"{rep} {view['name']:6} {label:22} level {pts.get('level')} read {pts.get('read')} "
                        f"shown {pts.get('shown')} reader {pts.get('ms')} ms, to points "
                        f"{run.get('to_points_ms')} ms, pans {pan}, shapes {(run.get('shapes') or {}).get('shapes')}, "
                        f"run {run.get('run_s')} s"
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
