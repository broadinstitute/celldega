# Celldega on Manifold

[Manifold.ai](https://www.manifold.ai/) is an AI-powered cloud platform for
life sciences research. The Broad Institute's Manifold site,
[broad.sc.manifold.ai](https://broad.sc.manifold.ai), provides a Celldega
environment: JupyterLab with Celldega installed. This page shows how to create
that environment in your workbench, run the notebook prepared for your data,
update Celldega, download your data to your own computer, and visualize
DegaFiles kept in your project's bucket.

## Create a Celldega environment

1. Sign in at [broad.sc.manifold.ai](https://broad.sc.manifold.ai) and open
   your workbench.
2. Select **Environments** in the sidebar, then **Add Environment**.

    ![A Manifold workbench's Compute Environments page with no environments and an Add Environment button](../../assets/img/manifold/environments_empty.png)

3. In the **New Compute Environment** dialog, enter a **Title**, such as
   `my-env`.

    ![The New Compute Environment dialog with fields for Title, Image, Environment Size, and Storage Size](../../assets/img/manifold/new_environment.png)

4. Open the **Image** menu and choose **Celldega**. The menu starts on
   RStudio.

    ![The Image menu listing RStudio, two Jupyter images, and Celldega](../../assets/img/manifold/image_menu_celldega.png)

5. Choose an **Environment Size** and a **Storage Size**. Sizes range from
   Large (2 vCPUs, 8 GiB memory) to 8X-Large (32 vCPUs, 128 GiB memory), and
   the menu shows the hourly cost of each. Storage starts at 50 GiB.

    ![The Environment Size menu with five sizes, from Large to 8X-Large, and their hourly costs](../../assets/img/manifold/environment_size.png)

6. Create the environment at the bottom of the dialog.

## Open JupyterLab

The new environment appears on the **Environments** page. Once it has started,
select **Open** to launch JupyterLab. The square button next to **Open** stops
the environment when you are done.

![The Compute Environments page listing a running environment, my-env, with an Open button](../../assets/img/manifold/environment_running.png)

## Run your notebook

JupyterLab's file browser lists the folders that the environment can reach.
Open the `workbench` folder to find the notebooks prepared for your data. The
raw instrument data is in `workbench/data/instrument_data`.

![JupyterLab in a Celldega environment: the file browser with the workbench folder, and a Launcher with the Python 3 (Celldega) kernel](../../assets/img/manifold/jupyterlab_launcher.png)

Open a notebook, such as `Celldega_Viz.ipynb`, and run its cells
(**Run → Run All Cells**) to visualize your data with Celldega. The notebook
uses the **Python 3 (Celldega)** kernel.

![A prepared notebook in JupyterLab showing a tissue section in a Celldega Landscape](../../assets/img/manifold/notebook_landscape.png)

The [Landscape guide](../../visualizations/landscape/index.md) describes how to
explore the tissue, and [Visualizations](../../visualizations/index.md)
introduces the other views.

To start an analysis of your own, choose **Python 3 (Celldega)** under
**Notebook** in the Launcher, then follow the
[Quick Start](../index.md#quick-start) or an
[example notebook](../../examples/index.md).

## Update Celldega

The environment comes with Celldega installed. To see which version, run this
in a notebook:

```python
import celldega as dega

dega.__version__
```

To update to the latest release, open a terminal (**Terminal** in the Launcher,
or **File → New → Terminal**), install [uv](https://docs.astral.sh/uv/), and
use it to upgrade Celldega:

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
source $HOME/.local/bin/env
uv pip install --system --upgrade celldega
```

To install a specific version instead, name it in the last command:

```bash
uv pip install --system celldega==0.30.1
```

`--system` installs into the environment's Python instead of a virtual
environment. Then restart the kernel of any open notebook
(**Kernel → Restart Kernel…**) and run its cells again, so that it loads the
new version.

## Download your data to your computer

To copy data from Manifold to your own computer, such as the raw instrument
data in `workbench/data/instrument_data`, get temporary AWS credentials and
the location of your data from the environment, then use them with the AWS
command line interface (CLI).

### 1. Get temporary credentials

Run this in a notebook in your environment:

```python
import boto3

# The environment's own AWS session
session = boto3.Session()

# Retrieve its temporary credentials
creds = session.get_credentials().get_frozen_credentials()

aws_creds = {
    "aws_access_key_id": creds.access_key,
    "aws_secret_access_key": creds.secret_key,
    "aws_session_token": creds.token,  # required with temporary credentials
}

print(aws_creds)
```

!!! warning "Treat the credentials as a password"

    Anyone who has them can read your data. Clear the cell's output once you
    have copied them (**Edit → Clear Cell Output**), so that they are not saved
    in the notebook.

### 2. Find your bucket and path

In the same notebook, print the name of your S3 bucket and the path of your
project's data in it:

```python
import os

env = os.environ

bucket = env["S3_BUCKET"]
project_id = env["PROJECT_ID"]

print("Bucket:", bucket)
print("Project ID:", project_id)

s3_path = f"{bucket}/research/projects/{project_id}/"
print(s3_path)
```

The last line printed is the path to use with the CLI in step 4.

### 3. Set the credentials on your computer

[Install the AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)
on your computer if it does not have it; `aws --version` shows whether it does.
Then open a terminal and set the three values printed in step 1. All three are
needed, including the session token.

=== "macOS and Linux"

    ```bash
    export AWS_ACCESS_KEY_ID="<aws_access_key_id>"
    export AWS_SECRET_ACCESS_KEY="<aws_secret_access_key>"
    export AWS_SESSION_TOKEN="<aws_session_token>"
    ```

=== "Windows PowerShell"

    ```powershell
    $Env:AWS_ACCESS_KEY_ID = "<aws_access_key_id>"
    $Env:AWS_SECRET_ACCESS_KEY = "<aws_secret_access_key>"
    $Env:AWS_SESSION_TOKEN = "<aws_session_token>"
    ```

The values apply to that terminal window only, and are gone when you close it.

### 4. Download your data

In the same terminal, list your data, then download a folder or a single file.
Write `s3://` followed by the path printed in step 2, shown here as
`BUCKET/research/projects/PROJECT_ID/`.

```bash
# List what is there
aws s3 ls s3://BUCKET/research/projects/PROJECT_ID/

# Download a folder and everything in it
aws s3 sync s3://BUCKET/research/projects/PROJECT_ID/FOLDER FOLDER

# Download one file into the current folder
aws s3 cp s3://BUCKET/research/projects/PROJECT_ID/FILE .
```

`FOLDER` and `FILE` stand for names that the first command lists.

`aws s3 sync` copies only files that are missing or have changed, so an
interrupted download continues when you run it again.

The credentials are temporary. If a command reports an expired token, run the
notebook cell of step 1 again and set the new values. In Python, pass the same values to
boto3, for example `boto3.client("s3", **aws_creds)`.

## Visualize DegaFiles stored on your Manifold bucket

A workbench folder is a prefix of your project's S3 bucket,
`s3://$S3_BUCKET/research/projects/$PROJECT_ID/`, mounted at `~/workbench`. The
bucket is private, so the browser cannot fetch DegaFiles from it anonymously.
Give the Landscape temporary AWS credentials (`creds`) and it signs its own
requests to the bucket.

### 1. Use Celldega 0.30.1 or newer

`dega.viz.aws_creds` and the per-dataset transforms used below need Celldega
0.30.1. Check the version with `dega.__version__`. If the environment's
**Python 3 (Celldega)** kernel is older, make a kernel of your own from a
terminal, in a fresh environment:

```bash
python -m venv ~/celldega-env
~/celldega-env/bin/pip install "celldega[aws,scanpy]>=0.30.1" ipykernel
~/celldega-env/bin/python -m ipykernel install --user --name celldega --display-name "Python (Celldega)"
```

Then choose **Python (Celldega)** as the notebook's kernel. The `aws` extra
installs what `aws_creds` needs at versions that agree with the rest of the
environment. Do not `pip install boto3` on top: it brings a newer `botocore`
than the environment's `aiobotocore` allows, and `pip check` then fails.

### 2. Put the DegaFiles in the bucket

Copy them with `aws s3 sync`, not through the `~/workbench` mount. DegaFiles
are thousands of small tile files, and in our tests `aws s3 sync` took 15 to 35
seconds for a section that took about 45 minutes through the mount.

```bash
aws s3 sync --only-show-errors DegaFiles/my_section \
    "s3://$S3_BUCKET/research/projects/$PROJECT_ID/data/my_cohort/DegaFiles/my_section"
```

### 3. Point the Landscape at the bucket, with credentials

```python
import os

import botocore.session
import celldega as dega

# Temporary credentials from this kernel's AWS session, in the form the widgets take.
creds = dega.viz.aws_creds()

region = botocore.session.Session().get_config_variable("region") or "us-east-1"
FOLDER = "data/my_cohort/DegaFiles"  # path under the workbench folder
BUCKET_URL = (
    f"https://{os.environ['S3_BUCKET']}.s3.{region}.amazonaws.com"
    f"/research/projects/{os.environ['PROJECT_ID']}/{FOLDER}"
)

landscape = dega.viz.Landscape(
    technology="Xenium",
    base_url=f"{BUCKET_URL}/my_section",
    creds=creds,
)
landscape
```

With `creds`, Python also reads the section's `micron_to_image_transform.csv`
from the bucket, which the Landscape needs to return drawn gates and
neighborhoods in microns.

### Several sections in one view

For a group landscape, give `base_url` a `{dataset}` placeholder and the list
of sections. With an AnnData whose cells are named `<section>_<cell_id>`, color
every section by the same clusters and link a Clustergram:

```python
from pathlib import Path

import anndata as ad

SECTIONS = ["section_1", "section_2", "section_3"]
adata = ad.read_h5ad(Path.home() / "workbench/data/my_cohort/cohort.h5ad")

landscape = dega.viz.Landscape(
    technology="Xenium",
    base_url=f"{BUCKET_URL}/{{dataset}}",
    datasets=SECTIONS,
    creds=creds,
    adata=adata,
    cell_name_prefix=True,
    cluster_attr="leiden",
    grid=(1, len(SECTIONS)),
)
matrix = dega.clust.Matrix(adata, groupby="leiden", rank_genes_groups=True)
matrix.norm("row", by="zscore")
matrix.cluster(view="rank_genes_groups")
clustergram = dega.viz.Clustergram(matrix=matrix)
dega.viz.spatial_clustergram(landscape, clustergram, enrich=True)
```

Each section's label sits above its image, and each section keeps its own
transform: a gate drawn on a section comes back in that section's microns.
The [cohort example](../../examples/tutorial_notebooks/Xenium_HCRC_Cohort_Landscape-Clustergram-Enrich.ipynb)
shows the whole workflow on public data.

### Things to know

- **The credentials expire** after a few hours. If tiles stop loading, run the
  cell that makes `creds` and the widget again.
- **Do not save the notebook with widget state.** The widget's state holds the
  credentials. JupyterLab's **Save Widget State Automatically** is off by
  default; keep it off. When executing notebooks with `nbconvert` or
  `nbclient`, pass `--ExecutePreprocessor.store_widget_state=False`.
- **The view is private.** Only people with access to the project's bucket can
  open it. To share a view publicly, host the DegaFiles publicly (see
  [Host and share prepared data](../index.md#host-and-share-prepared-data))
  and leave out `creds`.
- **New files can take minutes to appear in `~/workbench`.** The mount caches
  folder listings: a file just written with `aws s3 sync` can stay invisible
  there for up to about 15 minutes. Code that reads from the mount right after
  an upload should wait for the file, or read it from the bucket.

### Without credentials

Jupyter's own `/files/` endpoint also serves the workbench folder to the
browser, on the notebook's origin, so a Landscape can read DegaFiles through it
without `creds`. Kernels do not have `JUPYTER_SERVER_URL`, so read the server's
base URL from its runtime file. Python cannot read a `/files/` path, so give
the transform from the mounted folder:

```python
import json
from pathlib import Path

from jupyter_core.paths import jupyter_runtime_dir

FOLDER = "data/my_cohort/DegaFiles"
server = max(Path(jupyter_runtime_dir()).glob("jpserver-*.json"), key=lambda p: p.stat().st_mtime)
info = json.loads(server.read_text())

landscape = dega.viz.Landscape(
    technology="Xenium",
    base_url=f"{info['base_url'].rstrip('/')}/files/workbench/{FOLDER}/my_section",
    transform=Path.home() / "workbench" / FOLDER / "my_section",
)
```

`transform` takes the DegaFiles folder (or the path of its
`micron_to_image_transform.csv`), a matrix, or a list with one per dataset.

### Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `KeyError: 'JUPYTER_SERVER_URL'` | Kernels do not get that variable | Use the bucket URL with `creds`, or the runtime file above |
| Tiles do not load; 403 in the browser console | No `creds`, or they expired | Run `dega.viz.aws_creds()` and the widget cell again |
| Warning: "Could not read the micron-to-image transform … Using the identity" | Python cannot read `base_url` | Pass `creds`, or `transform=` from the mounted folder |
| `FileNotFoundError` for a file you just uploaded | The mount's cache | Wait a few minutes, or read it from the bucket |
| `pip check` fails after `pip install boto3` | `botocore` too new for `aiobotocore` | Use the `aws` extra instead, in a fresh environment |
| `'csr_array' object has no attribute 'getnnz'` from `sc.pp.neighbors` | `pynndescent` 0.7 or newer with Scanpy 1.11 | Use Celldega 0.30.1 or newer, which pins `pynndescent<0.7` and `umap-learn<0.6`, in a fresh environment |

[Manifold's Celldega example](https://www.manifold.ai/resources/your-old-data-has-new-stories-to-tell)
describes running Celldega on the platform.
