# Contributing to Celldega

Thank you for your interest in contributing to Celldega! 🧬

## What You Need

- **Python 3.11 or 3.12** → [Download here](https://python.org/downloads/)
- **uv** → [Installation guide](https://docs.astral.sh/uv/getting-started/installation/) (the setup script creates a standalone Python 3.12 environment)
- **Node.js and npm** → [Package requirements](package.json)
- **Git** → [Download here](https://git-scm.com/)

## 🚀 Quick Start (one-time!)

```bash
# Clone Celldega repo
git clone https://github.com/broadinstitute/celldega.git
cd celldega

# Setup everything: Python venv, install dependencies, pre-commit hooks
bash ./scripts/setup.sh
```

That's it! Your development environment is ready. 🎉

## 🔄 Daily Development Workflow

### 1. Start Your Session

```bash
source dega/bin/activate    # Activate environment
npm run dev                 # Start development server
```

### 2. Make Your Changes

- Write clear, descriptive code
- Add tests for new features
- Test in Jupyter: `jupyter lab notebooks/`; published tutorials live in `docs/examples/`

### 3. Before Committing

```bash
bash ./scripts/test.sh           # Run all tests
git commit -m "feat: your amazing feature"
```

**That's the entire workflow!** Our automation handles formatting, linting, and quality checks.

## 🛠️ Project Configuration & Tooling

Understanding the project's tooling helps you contribute more effectively. Here's what's configured where:

| File/Directory                  | Purpose                  | Tools Configured                                        |
| ------------------------------- | ------------------------ | ------------------------------------------------------- |
| **🔄 CI/CD & Automation**       |
| `.github/workflows/ci.yml`      | Continuous Integration   | pytest, Jest, ESLint, Prettier, Ruff, Safety, Bandit    |
| `.github/dependabot.yml`        | Dependency updates       | Automated Python, npm, and GitHub Actions updates       |
| `.pre-commit-config.yaml`       | Git hooks                | Ruff (Python), Prettier, ESLint, basic file checks      |
| **🐍 Python Configuration**     |
| `pyproject.toml`                | Python package config    | pytest, Ruff (linting + formatting), build system       |
| **🌐 JavaScript Configuration** |
| `package.json`                  | JavaScript dependencies  | Jest (testing), ESLint (linting), Prettier (formatting) |
| `eslint.config.js`              | JavaScript linting rules | ESLint with import ordering, code quality rules         |
| `jest.setup.js`                 | Test environment setup   | Jest with jsdom, testing-library                        |
| **💻 Development Scripts**      |
| `scripts/setup.sh`              | Environment setup        | Python venv, npm install, pre-commit hooks              |
| `scripts/test.sh`               | Test runner              | pytest, Jest, linting checks                            |
| `scripts/utils.sh`              | Shared utilities         | Helper functions for scripts                            |
| **👷🏻 Build & Bundling**         |
| `build.js`                      | JavaScript bundling      | esbuild with WASM support                               |

### What Runs Where

**On Every Commit (Pre-commit Hooks):**

- ✅ Ruff formats and lints Python code
- ✅ Prettier formats JavaScript/JSON/YAML
- ✅ ESLint checks JavaScript code quality
- ✅ Basic file checks (trailing whitespace, merge conflicts)

**On Every Push/PR (CI Pipeline):**

- 🧪 **Testing**: pytest (Python), Jest (JavaScript)
- 🔍 **Code Quality**: Ruff, ESLint, Prettier checks
- 🔒 **Security**: Safety (Python deps), Bandit (code analysis)
- 📦 **Build**: Package building and installation tests
- 🚀 **Release**: Automated PyPI publishing on tags

## 🧪 Testing

### 1. Run Tests

```bash
bash ./scripts/test.sh           # Run everything
bash ./scripts/test.sh python    # Python tests only
bash ./scripts/test.sh js        # JavaScript tests only
bash ./scripts/test.sh coverage  # Generate coverage report
```

### 2. Writing Tests

**🐍 Python (pytest) - Add tests like this:**

```python
# tests/unit/test_my_feature.py
from celldega.utils import my_function

def test_my_function():
    result = my_function('input')
    assert result == 'expected'
```

**🌐 JavaScript (Jest) - Add tests like this:**

```javascript
// js/__tests__/myFeature.test.js
import { myFunction } from '../utils/myFeature.js';

test('should handle basic case', () => {
  expect(myFunction('input')).toBe('expected');
});
```

## Documentation terminology

Use **Snapshot** (plural **Snapshots**) for Celldega's captured visualization
artifact: a screenshot (raster image), a memo, and reproducibility metadata. The
screenshot is its visual component; Snapshot names the whole artifact, whether
held in memory or exported as a PNG. Capitalize it as a product concept, like
Landscape, Clustergram and Yearbook. See the [Snapshot guide](docs/visualizations/snapshots.md).

Use **screenshot** for the image component or an ordinary screen capture, and
**state query** for observations returned by `get_state()` / `request_state()`.
Neither alone is a complete Snapshot. A **saved view** refers to the settings and
data identity used to restore a Snapshot's view.

Prefer `snapshot()`, `load_snapshot()`, `load_snapshots()`, `snapshot_dir`,
`snapshot_metadata` and JavaScript's `snapshot_png()` in new examples. Preserve
existing API names, file paths and schema keys when documenting compatibility or
interfaces that still use `screenshot`, such as Clerk's `screenshot_dir` and
`screenshots` attributes.

## 📓 Rendering Docs Notebooks (Widget Embedding)

See the [documentation maintenance checklist](.github/DOCS_MAINTENANCE.md) for
prioritized notebook reruns, supporting-data uploads, and screenshots.

The example notebooks under `docs/examples/` render their interactive widgets
(`Landscape`, `Clustergram`, …) statically in the built docs by **embedding the
widget state** into the notebook. `mkdocs-jupyter` renders that saved state — it
does **not** execute notebooks at build time — so the state must be present in
the committed `.ipynb`.

Render a notebook with embedded widget state using `nbconvert`:

```bash
# In place — re-executes the notebook and embeds widget state
CELLDEGA_ESM_VERSION=<released-version> jupyter nbconvert \
  --to notebook --execute --inplace \
  --ExecutePreprocessor.timeout=900 \
  --ExecutePreprocessor.iopub_timeout=120 \
  docs/examples/brief_notebooks/YourNotebook.ipynb

# Standalone HTML export (writes YourNotebook.html next to it)
CELLDEGA_ESM_VERSION=<released-version> jupyter nbconvert --to html --execute \
  --ExecutePreprocessor.timeout=900 \
  --ExecutePreprocessor.iopub_timeout=120 \
  docs/examples/brief_notebooks/YourNotebook.ipynb
```

Two flags/vars matter:

- **`CELLDEGA_ESM_VERSION=<released-version>`** (e.g. `0.17.0`) — makes each
  widget load `celldega.js` from jsdelivr via a tiny `_esm` shim instead of
  inlining the ~10 MB bundle once per widget. The pinned version **must be
  published to npm**. Without it (or with `CELLDEGA_LOCAL_ESM=1`) the local
  bundle is inlined: self-contained and offline-capable, but ~10 MB per widget.
  For local JS development (`npm run dev`/HMR), set `CELLDEGA_LOCAL_ESM=1` so the
  widget uses your working `celldega.js` rather than the CDN.
- **`--ExecutePreprocessor.iopub_timeout=120`** — the `Landscape` emits large
  (10 MB+) messages; the default 4 s timeout drops them, leaving blank widgets.
  (`store_widget_state` is already `True` by default, so widget state is embedded
  automatically.)

Notes:

- nbconvert runs the kernel in the **notebook's own directory**, so a notebook
  with a repo-root-relative data path will resolve it relative to that directory.
- Sanity-check that the bundle wasn't inlined (shim ≈ 105 bytes, inlined ≈ 10 MB):

  ```bash
  python -c "import json,sys; s=json.load(open(sys.argv[1]))['metadata'].get('widgets',{}).get('application/vnd.jupyter.widget-state+json',{}).get('state',{}); print('max _esm bytes:', max((len(json.dumps(m['state']['_esm'])) for m in s.values() if '_esm' in m.get('state',{})), default=0))" \
    docs/examples/brief_notebooks/YourNotebook.ipynb
  ```

- These notebooks are matched by the `*.ipynb` rule in `.gitignore`, so commit a
  new one explicitly with `git add -f docs/examples/.../YourNotebook.ipynb`.

### Writing an example notebook that others can adapt

A reader, or an AI agent working for one, should be able to point an example at
their own data without reading all of it:

- **Say what it shows first.** Start with a title and a paragraph on what the
  notebook shows, not with a version note or a bare link: they open its
  plain-text copy, which is what an agent reads.
- **Put every input in the first code cell**, as named constants: the DegaFiles
  URLs, the AnnData and the `obs` columns. Read hosted data (GitHub, Hugging
  Face), cached in the system temp folder; no paths into a checkout.
- **Check the version** there too (`celldega>=<the release the notebook needs>`).
- **End with a "Use your own data" section**: a table of what to change, and what
  the data needs (cell names, columns, units). See
  `docs/examples/tutorial_notebooks/Xenium_HCRC_Cohort_Landscape-Clustergram-Enrich.ipynb`.
- **Add its card** to `docs/examples/index.md`, with its image:
  add the notebook to `CARDS` in `scripts/docs_screenshots/example_cards.py`,
  build the docs, and run that script (its docstring has the commands). The
  card's line of description is also the notebook's description in `llms.txt`.
- **Leave out what only your machine has**: no `%pip install` cell (its output
  records your folders), no `CELLDEGA_LOCAL_ESM`, `ANYWIDGET_HMR` or
  `widget._esm = ...` (each embeds a copy of the bundle, about 12 MB a widget),
  and a `python3` kernel, not one named after your environment.

Execute docs notebooks in a clean environment with the published release
(`uv venv`, then `uv pip install celldega==<version> scanpy squidpy nbconvert
ipykernel`), not the development checkout, so the notebook is tested as a reader
will run it. Add `--ExecutePreprocessor.kernel_name=python3` to the `nbconvert`
command: without it a notebook runs in the kernel it names, which may be
another environment.

Each built notebook page also gets a plain-text copy for AI agents,
`<page URL>index.html.md`, written by `scripts/notebook_markdown.py` (its text,
code and short text outputs, without widget state). `llms.txt` links those
copies. To read a notebook in a checkout, run
`python scripts/notebook_markdown.py <notebook.ipynb>`.

### Sharing an unlisted example

To share a work-in-progress notebook without listing it in the documentation:

1. Copy the dev notebook into `docs/examples/tutorial_notebooks/`, removing
   local-only `CELLDEGA_LOCAL_ESM` / `ANYWIDGET_HMR` setup, and embed its widget
   state as described above. Preserve the dev notebook's current display sizes.
2. Add its docs-relative path to `not_in_nav` in `mkdocs.yaml`. Do not put it in
   `exclude_docs` (that prevents publication), `nav`, or the examples index.
3. Build and publish the docs, then share the notebook's direct URL:
   `https://broadinstitute.github.io/celldega/examples/tutorial_notebooks/YourNotebook/`.

`scripts/unlisted_docs.py` adds a work-in-progress notice and `noindex` metadata,
and excludes these pages from site search and the sitemap. Unlisted pages are
still public, and readers can forward their links. To graduate a notebook into
the listed examples, remove it from `not_in_nav` and add its navigation/index
entries.

## 🎨 Code Style

**No need to worry about formatting!** Our pre-commit hooks automatically:

- ✅ Format Python code with Ruff
- ✅ Format JavaScript code with Prettier
- ✅ Fix linting issues
- ✅ Check for common mistakes

### Naming Conventions

- **Python**: `snake_case` functions, `PascalCase` classes
- **JavaScript**: `camelCase` functions, `PascalCase` classes
- **Files**: `my_module.py`, `myComponent.js`
- **Type Annotations**: Always add proper typing for better code clarity and IDE support

<details>
<summary><strong>Python Typing Examples</strong></summary>

```python
from typing import List, Optional, Dict, Any
import pandas as pd

def process_cell_data(
    cells: pd.DataFrame,
    cluster_labels: Optional[List[int]] = None,
    metadata: Dict[str, Any] = {}
) -> pd.DataFrame:
    """Process cell data with optional clustering information."""
    # Implementation here
    return processed_cells
```

</details>

<details>
<summary><strong>JavaScript JSDoc Examples</strong></summary>

```javascript
/**
 * Render cells on deck.gl layer with interactive selection
 * @param {Array<{x: number, y: number, cluster: number}>} cellData - Array of cell coordinates
 * @param {Object} options - Rendering options
 * @param {string} options.colorBy - Property to color cells by
 * @param {boolean} options.interactive - Enable cell selection
 * @returns {Promise<DeckGLLayer>} Configured deck.gl layer
 */
async function renderCellLayer(cellData, options = {}) {
  // Implementation here
  return layer;
}
```

</details>

<details>
<summary><strong>TypeScript Examples</strong></summary>

```typescript
interface CellData {
  x: number;
  y: number;
  cluster: number;
  [key: string]: any;
}

interface RenderOptions {
  colorBy?: string;
  interactive?: boolean;
  opacity?: number;
}

async function renderCellLayer(
  cellData: CellData[],
  options: RenderOptions = {}
): Promise<DeckGLLayer> {
  // Implementation here
  return layer;
}
```

</details>

## 📝 Commit Message Structure

Use these prefixes:

```bash
# STRUCTURE: "activity(module): ..."

git commit -m "feat(deck-gl): implement interactive cell selection widget" # New Feature
git commit -m "optim(deck-gl): optimize WebGL shader compilation for speed" # Optimization
git commit -m "fix(deck-gl): resolve memory leak in large dataset rendering" # Bug fix
git commit -m "hotfix(deck-gl): 🔴 resolve data loading issue"       # Hot bug fix (needs urgent rework -> create GitHub/Jira issue)
git commit -m "docs(deck-gl): add WebGL troubleshooting guide for users" # Documentation
git commit -m "test(deck-gl): add integration tests for widget lifecycle" # tests
git commit -m "infra(jest): configure coverage reporting for CI pipeline" # Infrastructure

```

## 🐛 Reporting Issues

**Found a bug?** Use our issue templates:

- 🐛 **Bug Report**: Include your environment and steps to reproduce
- 🎁 **Feature Request**: Describe what you'd like to see
- 📚 **Documentation**: Suggest improvements to docs or examples

## 💡 Contribution Ideas

### For Biology Researchers

- 🧬 Add example datasets from your research
- 📊 Create tutorial notebooks
- 📝 Improve documentation with domain expertise
- 🧪 Test with real-world data and report issues

### For Developers

- ⚡ Optimize performance for large datasets
- 🎨 Improve visualization components
- 🔧 Add new analysis algorithms
- 🌐 Enhance web integration

### For Everyone

- 📖 Fix typos and improve clarity
- 🧪 Add tests for edge cases
- 🎯 Improve user experience
- 🤝 Help others in discussions

## 🆘 Getting Help

**Stuck?** Here's how to get unstuck:

### Quick Fixes

```bash
./scripts/setup.sh --status    # Check what's wrong
./scripts/setup.sh --reset     # Nuclear option - fresh start
./scripts/setup.sh --verbose   # See detailed output
```

<details>
<summary><strong>Common Issues</strong></summary>

**"Permission denied"**

```bash
chmod +x scripts/*.sh
```

**"Python/Node.js/npm not found"**

- Install from links above
- Check versions: `python --version`, `node --version`, `npm --version`

**"npm: command not found"**

```bash
# npm comes with Node.js - install Node.js from nodejs.org
# or update Node.js to get latest npm
```

**"Import errors"**

```bash
./scripts/setup.sh             # Reinstall dependencies
```

**"Tests failing"**

```bash
bash ./scripts/test.sh --verbose    # See detailed error messages
```

**"node_modules missing"**

```bash
npm install                    # Reinstall JavaScript dependencies
```

</details>

### Still Stuck?

- 💬 [GitHub Discussions](https://github.com/broadinstitute/celldega/discussions) - Ask questions
- 🐛 [GitHub Issues](https://github.com/broadinstitute/celldega/issues) - Report bugs
- 📧 Contact maintainers directly

## 🏗️ Development Environment Details

<details>
<summary>Click for advanced setup options</summary>

### JavaScript Build Options

```bash
npm run dev               # Watch and rebuild the widget bundle
npm run watch             # Watch mode (same build script)
npm run build             # Production build
```

### Testing Options

```bash
pytest tests/unit/         # Specific test directory
pytest -k "test_clustering" # Tests matching pattern
pytest --cov-report=html   # HTML coverage report
npm run test:js:watch     # JavaScript tests in watch mode
```

### npm Commands

```bash
npm install               # Install all dependencies
npm ci                    # Install from lockfile (CI)
npm run test:js          # Run JavaScript tests
npm run lint:js          # Lint JavaScript code
npm run format:js        # Format JavaScript code
npm outdated             # Check for outdated packages
npm update               # Update dependencies
```

### VS Code Setup

Install these extensions for the best experience:

- **Python** - Core Python support
- **Ruff** - Python linting and formatting
- **ESLint** - JavaScript linting
- **Prettier** - Code formatting
- **Jupyter** - Notebook support

</details>

## 🏆 Recognition

Contributors are celebrated in:

- 📈 GitHub contributors graph
- 📰 Release notes for significant contributions
- 🎉 Special mentions in community updates

## 🌟 Pro Tips

1. **Start small** - Fix documentation or add a simple test first
2. **Ask early** - Use Discussions to validate ideas before coding
3. **Test thoroughly** - Include edge cases and error conditions
4. **Document changes** - Help future contributors understand your work
5. **Be patient** - We review all contributions carefully
6. **Use npm efficiently** - It comes with Node.js and handles all dependencies well!

## 🤝 Code of Conduct

We're building something amazing together! Please be:

- 🤝 **Respectful** - Everyone was new once
- 🌍 **Inclusive** - Welcome diverse perspectives
- 🏗️ **Constructive** - Focus on solutions
- 🎓 **Educational** - Help others learn

---

**Ready to contribute?** Fork the repo and dive in! We can't wait to see what you build. 🚀

_Need help?_ Don't hesitate to reach out - we're here to help you succeed!
