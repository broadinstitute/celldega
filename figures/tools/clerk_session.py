"""Ask a Clerk session a figure's questions, in a headless JupyterLab.

A figure's conversation is a real Clerk session: this script opens a session
notebook (Landscape | Clustergram | Clerk, which reopens its saved case), runs it in
JupyterLab under headless Chrome, types each question into Clerk's chat box, waits
for the answer, and saves the case once at the end with Clerk's own Save tool. It
logs each answer (a screenshot and the page's text) under
``figures/build/clerk_session/``.

    python figures/tools/clerk_session.py notebooks/clerk/Clerk_Atera_Kidney_Figure.ipynb \\
        --case notebooks/clerk/clerk_files/atera_kidney_figure \\
        --ask "Why does endothelial cluster 20 express podocyte genes?" \\
        --code 'spatial.show("Cells")'   # optional: run code in the kernel first

Clerk asks Claude through the ``claude`` command-line tool with your own login, so
JupyterLab runs without this process's CLAUDE*/ANTHROPIC* environment variables.
Needs Playwright (``uv run --no-project --with playwright python ...``) and Chrome.
"""

from __future__ import annotations

import argparse
import asyncio
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import time
import urllib.request


REPO = Path(__file__).resolve().parents[2]
JUPYTER = REPO / "dega/bin/jupyter"
LOGS = REPO / "figures/build/clerk_session"
IDLE = "Ask about what you see"  # the start of the chat box's placeholder when idle


def log(*parts) -> None:
    line = time.strftime("%H:%M:%S ") + " ".join(str(p) for p in parts)
    print(line, flush=True)
    with (LOGS / "session.log").open("a") as f:
        f.write(line + "\n")


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start_jupyter(root: Path, port: int, token: str) -> subprocess.Popen:
    env = {k: v for k, v in os.environ.items() if not k.startswith(("CLAUDE", "ANTHROPIC"))}
    cmd = [
        str(JUPYTER),
        "lab",
        "--no-browser",
        f"--port={port}",
        f"--IdentityProvider.token={token}",
        f"--ServerApp.root_dir={root}",
        "--LabApp.expose_app_in_browser=True",
        # A plain single-user session: no real-time collaboration documents.
        "--YDocExtension.disable_rtc=True",
    ]
    out = (LOGS / "jupyter.log").open("w")
    proc = subprocess.Popen(cmd, cwd=root, env=env, stdout=out, stderr=subprocess.STDOUT)
    for _ in range(120):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/api/status?token={token}", timeout=2)
            return proc
        except OSError:
            time.sleep(1)
    proc.terminate()
    raise RuntimeError("JupyterLab did not start")


async def open_notebook(page, port: int, token: str, notebook: str) -> None:
    """Open the notebook in a fresh workspace, run it once its kernel is ready, and
    wait for Clerk's chat box (displaying the widgets again if the first display
    reached the browser before the widgets did)."""
    workspace = f"figure{secrets.token_hex(4)}"
    await page.goto(
        f"http://127.0.0.1:{port}/lab/workspaces/{workspace}/tree/{notebook}?token={token}"
    )
    await page.wait_for_function("window.jupyterapp && window.jupyterapp.shell", timeout=180_000)
    await page.wait_for_selector(".jp-Notebook", timeout=180_000)
    await page.wait_for_function(
        """() => {
          const w = window.jupyterapp.shell.currentWidget;
          const k = w && w.context && w.context.sessionContext.session?.kernel;
          return k && k.connectionStatus === 'connected' && k.status === 'idle';
        }""",
        timeout=180_000,
        polling=1000,
    )
    await page.wait_for_timeout(3000)
    await page.evaluate("() => window.jupyterapp.commands.execute('notebook:run-all-cells')")
    log("running the notebook")
    for minute in range(10):
        try:
            await page.wait_for_selector(f"textarea[placeholder^='{IDLE}']", timeout=60_000)
            break
        except Exception:
            await page.screenshot(path=str(LOGS / f"waiting_{minute}.png"))
            rerun = await page.evaluate(
                """() => {
                  const nb = window.jupyterapp.shell.currentWidget.content;
                  const i = nb.widgets.findIndex(
                    (c) => c.model.sharedModel.getSource().trim().endsWith('views'));
                  if (i < 0) return false;
                  nb.activeCellIndex = i;
                  window.jupyterapp.commands.execute('notebook:run-cell');
                  return true;
                }"""
            )
            log(f"still waiting ({minute + 1} min); displayed the widgets again: {rerun}")
    else:
        raise RuntimeError("Clerk did not appear")
    await page.wait_for_timeout(30_000)  # the Landscape and Clustergram load
    await page.screenshot(path=str(LOGS / "ready.png"), full_page=True)


async def run_code(page, code: str) -> None:
    """Run code in the notebook's kernel (no cell is added), e.g. to show a view."""
    error = await page.evaluate(
        """async (code) => {
          const k = window.jupyterapp.shell.currentWidget.context.sessionContext.session.kernel;
          const future = k.requestExecute({ code, store_history: false });
          let error = null;
          future.onIOPub = (msg) => {
            if (msg.header.msg_type === 'error') error = `${msg.content.ename}: ${msg.content.evalue}`;
          };
          await future.done;
          return error;
        }""",
        code,
    )
    if error:
        raise RuntimeError(f"code failed: {error}")
    log("ran:", code.replace("\n", "; ")[:160])


async def ask(page, number: int, question: str) -> None:
    box = page.locator(f"textarea[placeholder^='{IDLE}']").first
    await box.fill(question)
    await box.press("Enter")
    button = page.locator("button", has_text=re.compile(r"^(Ask|…)$")).first
    handle = await button.element_handle()
    started = time.time()
    try:
        await page.wait_for_function(
            "b => b.textContent.trim() === '…'", arg=handle, timeout=60_000
        )
    except Exception:
        log("did not see Clerk start working")
    await page.wait_for_function(
        "b => b.textContent.trim() === 'Ask'", arg=handle, timeout=45 * 60_000, polling=2000
    )
    log(f"{number}: answered in {time.time() - started:.0f} s")
    await page.wait_for_timeout(3000)
    await page.screenshot(path=str(LOGS / f"{number:03d}.png"), full_page=True)
    (LOGS / f"{number:03d}.txt").write_text(await page.evaluate("() => document.body.innerText"))


async def run(notebook: Path, case: Path, questions: list[str], code: list[str]) -> None:
    from playwright.async_api import async_playwright

    LOGS.mkdir(parents=True, exist_ok=True)
    root = notebook.parent.resolve()
    port, token = free_port(), secrets.token_hex(12)
    server = start_jupyter(root, port, token)
    log("JupyterLab up on port", port)
    try:
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(channel="chrome", headless=True)
            # 2x pixels (as on a high-density screen): sharper captures for Clerk.
            page = await browser.new_page(
                viewport={"width": 2200, "height": 1300}, device_scale_factor=2
            )
            page.on("pageerror", lambda e: log("page error:", str(e)[:200]))
            await open_notebook(page, port, token, notebook.name)
            for snippet in code:
                await run_code(page, snippet)
            if code:
                await page.wait_for_timeout(20_000)  # the views it changed load
                await page.screenshot(path=str(LOGS / "after_code.png"), full_page=True)
            for number, question in enumerate(questions, start=1):
                log(f"{number}: {question}")
                await ask(page, number, question)
            if questions:
                # Clerk's Save tool, once (each save adds a note to the conversation).
                await page.locator("button", has_text=re.compile(r"^Save$")).first.click()
                await page.wait_for_timeout(5000)
                saved = sorted(
                    (case / "conversations").glob("conversation*.json"), key=os.path.getmtime
                )
                log("saved:", saved[-1].name if saved else "nothing")
            await browser.close()
    finally:
        server.terminate()
        log("stopped")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("notebook", type=Path)
    parser.add_argument("--case", type=Path, required=True, help="the case folder Clerk saves to")
    parser.add_argument(
        "--ask", action="append", default=[], help="a question (repeatable; none: just open it)"
    )
    parser.add_argument(
        "--code", action="append", default=[], help="code to run in the kernel first (repeatable)"
    )
    args = parser.parse_args()
    asyncio.run(run(args.notebook.resolve(), args.case.resolve(), args.ask, args.code))


if __name__ == "__main__":
    main()
