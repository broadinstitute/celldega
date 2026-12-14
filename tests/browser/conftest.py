"""Fixtures for the browser tests: a JupyterLab server, a headless browser, and a
notebook per test module.

The tests are collected only with ``CELLDEGA_BROWSER_TESTS=1``, so ``pytest`` and CI
skip them; see README.md. Each module defines ``CELLS`` (``{label: code}``), the
notebook its ``notebook`` fixture runs.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

import pytest

from .notebook import Lab, Notebook


ENABLED = os.environ.get("CELLDEGA_BROWSER_TESTS", "") not in ("", "0")
collect_ignore_glob = [] if ENABLED else ["test_*.py"]

REPO = Path(__file__).resolve().parents[2]
BUNDLE = REPO / "src" / "celldega" / "static" / "celldega.js"

# JupyterLab settings for the test server: no news or update prompts, and every cell
# kept on the page (not windowed), so widgets far down a notebook stay drawn.
LAB_SETTINGS = {
    "@jupyterlab/apputils-extension/notification": {"fetchNews": "false", "checkForUpdates": False},
    "@jupyterlab/notebook-extension/tracker": {"windowingMode": "none"},
}


def _check_build() -> None:
    """The kernel serves the local bundle: fail early if it is missing or stale."""
    import celldega

    if REPO / "src" not in Path(celldega.__file__).resolve().parents:
        pytest.fail(
            f"celldega is imported from {celldega.__file__}, not this checkout", pytrace=False
        )
    if not BUNDLE.exists():
        pytest.fail(f"no widget bundle at {BUNDLE}: run `npm run build`", pytrace=False)
    sources = [path for path in (REPO / "js").rglob("*.js") if "__tests__" not in path.parts]
    newest = max(sources, key=lambda path: path.stat().st_mtime)
    if newest.stat().st_mtime > BUNDLE.stat().st_mtime:
        pytest.fail(
            f"the widget bundle is older than {newest.relative_to(REPO)}: run `npm run build`",
            pytrace=False,
        )


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@pytest.fixture(scope="session")
def lab(tmp_path_factory):
    """A JupyterLab server with its own settings, workspaces and runtime files, so it
    never touches the user's own JupyterLab."""
    _check_build()
    root = tmp_path_factory.mktemp("jupyterlab")
    (root / "notebooks").mkdir()
    for plugin, settings in LAB_SETTINGS.items():
        package, name = plugin.rsplit("/", 1)
        folder = root / "config" / "lab" / "user-settings" / package
        folder.mkdir(parents=True, exist_ok=True)
        (folder / f"{name}.jupyterlab-settings").write_text(json.dumps(settings))

    port, token = _free_port(), secrets.token_hex(16)
    env = {
        **os.environ,
        "JUPYTER_CONFIG_DIR": str(root / "config"),
        "JUPYTER_DATA_DIR": str(root / "data"),
        "JUPYTER_RUNTIME_DIR": str(root / "runtime"),
        # Kernels inherit it: widgets load this checkout's bundle, served locally.
        "CELLDEGA_LOCAL_ESM": "serve",
    }
    command = [
        sys.executable,
        "-m",
        "jupyterlab",
        "--no-browser",
        "--ServerApp.ip=127.0.0.1",
        f"--ServerApp.port={port}",
        "--ServerApp.port_retries=0",
        f"--IdentityProvider.token={token}",
        f"--ServerApp.root_dir={root / 'notebooks'}",
        # window.jupyterapp lets the tests run cells and reach the kernel.
        "--LabApp.expose_app_in_browser=True",
    ]
    log_path = root / "jupyterlab.log"
    with log_path.open("w") as log:
        process = subprocess.Popen(command, env=env, stdout=log, stderr=subprocess.STDOUT, cwd=root)
    url = f"http://127.0.0.1:{port}"
    deadline = time.monotonic() + 120
    while True:
        if process.poll() is not None:
            pytest.fail(f"JupyterLab exited:\n{log_path.read_text()[-3000:]}", pytrace=False)
        try:
            with urllib.request.urlopen(f"{url}/api/status?token={token}", timeout=2):
                break
        except (urllib.error.URLError, ConnectionError, TimeoutError):
            if time.monotonic() > deadline:
                process.kill()
                pytest.fail(
                    f"JupyterLab didn't start:\n{log_path.read_text()[-3000:]}", pytrace=False
                )
            time.sleep(0.5)

    yield Lab(url, token, root)

    process.terminate()
    try:
        process.wait(timeout=30)
    except subprocess.TimeoutExpired:
        process.kill()


@pytest.fixture(scope="session")
def docs_site(tmp_path_factory):
    """The docs site, built from this checkout with ``mkdocs build`` and served on a
    free local port: the pages a visitor gets, with their own scripts and bundle.
    ``CELLDEGA_DOCS_SITE`` names a build to serve instead (to skip the build while
    working on a test)."""
    _check_build()
    docs_bundle = REPO / "docs" / "assets" / "js" / "celldega.js"
    if docs_bundle.read_bytes() != BUNDLE.read_bytes():
        pytest.fail(
            "docs/assets/js/celldega.js is not the current widget bundle: run `npm run build`",
            pytrace=False,
        )
    site = os.environ.get("CELLDEGA_DOCS_SITE")
    if not site:
        site = str(tmp_path_factory.mktemp("docs_site"))
        built = subprocess.run(
            [sys.executable, "-m", "mkdocs", "build", "-q", "-d", site],
            cwd=REPO,
            capture_output=True,
            text=True,
            timeout=900,
            check=False,
        )
        if built.returncode:
            pytest.fail(f"mkdocs build failed:\n{built.stderr[-3000:]}", pytrace=False)
    port = _free_port()
    process = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "http.server",
            str(port),
            "--bind",
            "127.0.0.1",
            "--directory",
            site,
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    url = f"http://127.0.0.1:{port}"
    deadline = time.monotonic() + 30
    while True:
        try:
            with urllib.request.urlopen(url, timeout=2):
                break
        except (urllib.error.URLError, ConnectionError, TimeoutError):
            if process.poll() is not None or time.monotonic() > deadline:
                process.kill()
                pytest.fail("the docs site could not be served", pytrace=False)
            time.sleep(0.2)

    yield url

    process.terminate()
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        process.kill()


@pytest.fixture(scope="session")
def browser():
    """Headless Chrome (or Playwright's Chromium), with software WebGL for deck.gl.
    ``CELLDEGA_BROWSER_HEADED=1`` shows the window."""
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        pytest.fail(
            "Playwright isn't installed: pip install -e '.[browser-tests]' (see tests/browser/README.md)",
            pytrace=False,
        )
    options = {
        "headless": not os.environ.get("CELLDEGA_BROWSER_HEADED"),
        "args": ["--enable-unsafe-swiftshader"],
    }
    with sync_playwright() as playwright:
        try:
            launched = playwright.chromium.launch(channel="chrome", **options)
        except Exception:
            launched = playwright.chromium.launch(**options)
        yield launched
        launched.close()


@pytest.fixture(scope="module")
def notebook(request, lab, browser):
    """The module's ``CELLS``, run in a new page; shared by the module's tests, in
    order."""
    module = request.module
    name = module.__name__.rsplit(".", 1)[-1]
    nb = Notebook(
        lab, browser, name, module.CELLS, viewport=getattr(module, "VIEWPORT", (1800, 1200))
    )
    try:
        nb.open()
        try:
            nb.run_all()
        except Exception:
            print(_failure_notes(nb, "setup"))
            raise
        finally:
            _note_recoveries(request.config, name, nb)
        yield nb
    finally:
        nb.close()


def _note_recoveries(config, name: str, nb) -> None:
    """Keep what the harness did to get a notebook running, for the run's summary:
    a passing run says nothing else of a kernel it had to ask again or replace."""
    notes = []
    if nb.kernel_asks:
        notes.append(f"its kernel was asked again {nb.kernel_asks} time(s) before it answered")
    notes.extend(f"it was given a new kernel ({why})" for why in nb.new_kernels)
    if nb.reruns:
        notes.append(f"cells run again: {', '.join(nb.reruns)}")
    if notes:
        recoveries = getattr(config, "_celldega_recoveries", None)
        if recoveries is None:
            recoveries = config._celldega_recoveries = []
        recoveries.append(f"{name}: {'; '.join(notes)}")


def pytest_terminal_summary(terminalreporter, config):
    """List the notebooks the harness had to nudge (see README.md, "How they work")."""
    recoveries = getattr(config, "_celldega_recoveries", None)
    if recoveries:
        terminalreporter.section("browser test notebooks that needed a nudge")
        for line in recoveries:
            terminalreporter.line(line)


def _failure_notes(nb, name: str) -> str:
    """Where a screenshot of the page was saved, and what its cells hold (the
    screenshot shows only the part of the page in view)."""
    notes = []
    try:
        notes.append(f"Screenshot: {nb.screenshot(name)}")
    except Exception as error:
        notes.append(f"No screenshot: {error}")
    try:
        notes.append(nb.describe())
    except Exception as error:
        notes.append(f"No description of the cells: {error}")
    return "\n".join(notes)


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    """When a test fails, save a screenshot of the page and report where it is and
    what each cell holds."""
    outcome = yield
    report = outcome.get_result()
    nb = getattr(item, "funcargs", {}).get("notebook")
    if report.when == "call" and report.failed and nb is not None:
        report.sections.append(("browser", _failure_notes(nb, item.name)))
    # A docs page (docs_page.DocsPage) writes its own notes.
    if report.when == "call" and report.failed:
        for value in getattr(item, "funcargs", {}).values():
            if hasattr(value, "failure_notes"):
                report.sections.append(("browser", value.failure_notes(item.name)))
