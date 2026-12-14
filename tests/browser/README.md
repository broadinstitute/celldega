# Browser tests

Functional tests of Celldega's widgets as people use them. Each test module writes
a notebook, runs it cell by cell in a real JupyterLab with a live kernel, and checks
the widgets in headless Chrome: what they draw, what clicks and zooms do, what
reaches Python, and that the page logs no errors.

They cover the interactions unit tests can't reach:

| Module                         | What it checks                                                                                                                                                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test_layouts.py`              | `spatial_clustergram` with a `Stack`: widgets side by side, one stack panel shown at a time, the switch and `Stack.selected` in step, a CLERK and ENRICH stack, caption links bringing the Landscape forward                        |
| `test_clustergram_matrices.py` | A Clustergram of several matrices: the MAT dropdown and descriptions, `active_matrix` both ways, each matrix's own zoom, a caption view switching matrices                                                                          |
| `test_group_landscape.py`      | `Landscape(grid=...)` of a cohort: datasets drawn side by side, no dataset menu, loading marks (cells, then a selected gene in every dataset), focus by click and by zoom, and its Snapshot reopened with `from_png` in the same grid on the dataset that was in focus |
| `test_multiverse_yearbook.py`  | The attribute menu under CELL, a Landscape opened by a `cluster_attr` other than `leiden`, and a multiverse Yearbook (`multiverse=...`): titles (as named by a dict), one shared camera, tooltips listing every portrait's category, and its Snapshot reopened with `from_png` as the same Yearbook on the saved view |
| `test_yearbook_datasets.py`    | A Yearbook with a portrait per dataset: titles, the dataset in focus in bold, its Snapshot reopened with `from_png`, focus by click and by zoom                                                                                                                            |
| `test_dataset_menu.py`         | The dataset menu under the IMG row: a Landscape of several datasets switching with it, and a Yearbook of cells showing one dataset's cells at a time, from the menu and from `dataset_index`                                        |

## Running them

They need Playwright, Chrome (or Playwright's Chromium), a current widget bundle,
and the network: the notebooks read the docs' public DegaFiles from GitHub.

```bash
uv pip install -e ".[dev,browser-tests]"   # or: uv pip install playwright
npm run build                               # the tests check that the bundle is current
CELLDEGA_BROWSER_TESTS=1 pytest tests/browser --no-cov
```

Without Chrome installed, run `playwright install chromium` once. The tests are
skipped (not collected) unless `CELLDEGA_BROWSER_TESTS=1`, so `pytest` and CI
don't run them. A run takes a few minutes.

- `CELLDEGA_BROWSER_HEADED=1` shows the browser window.
- `-k group_landscape` (or any pattern) runs some of them.
- When a test fails, a screenshot of the page is saved and its path printed under
  "browser" in the report, with each cell's prompt, the start of its outputs' text
  and the errors the page logged (the screenshot shows only the part of the page
  in view). The JupyterLab server's log is next to the screenshots
  (`jupyterlab.log`, in pytest's temporary folder).

## How they work

`conftest.py` starts a JupyterLab server of its own (a free port, a random token,
and its own settings, workspaces and runtime folders, so it never touches your
JupyterLab), with `CELLDEGA_LOCAL_ESM=serve` so widgets load this checkout's
bundle. `notebook.py` opens each module's notebook in a new browser page, runs its
cells one at a time through JupyterLab's own commands, and gives the tests the
output of a cell, Python values from the kernel (`notebook.value("cgm.active_matrix")`),
pictures of a canvas, and the page's errors.

With jupyter-server-documents, a kernel status message can be lost on its way to the
page, and the page then never hears that a cell finished. So a cell counts as
finished when JupyterLab's run command returns or, failing that, when the server
reports the kernel idle. A widget can also be drawn before its model arrives
("model not found"): a cell that shows that message is run again.

A kernel's answer to the page's first request can be lost as well (in about four
notebooks in ten), and JupyterLab asks only once, so the page asks the kernel
again every three seconds while the notebook opens. Now and then such a kernel
answers but runs no code: the server receives each request to run a cell, and the
cell never starts. A notebook whose kernel has not answered after 45 seconds, or
whose cell has not started after three requests over a minute with the kernel idle,
gets a new kernel and runs its cells again from the first, twice at most. The run's
summary lists the notebooks that needed any of this ("browser test notebooks that
needed a nudge"), and says whether a stalled kernel still ran code sent to it.

A test module defines `CELLS`, its notebook as `{label: code}`, and its tests take
the `notebook` fixture. The tests of a module share its page and run in order.
