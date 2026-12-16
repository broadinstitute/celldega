# Celldega on Manifold

[Manifold.ai](https://www.manifold.ai/) is an AI-powered cloud platform for
life sciences research. The Broad Institute's Manifold site,
[broad.sc.manifold.ai](https://broad.sc.manifold.ai), provides a Celldega
environment: JupyterLab with Celldega installed. This page shows how to create
that environment in your workbench, run the notebook prepared for your data,
update Celldega, and download your data to your own computer.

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
uv pip install --system celldega==0.30.0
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

## View other data stored on Manifold

Landscape reads DegaFiles through the browser. To view other data, set
`base_url` to a browser-readable data endpoint supported by your Manifold
workbench, with the workbench's access permissions; the bucket endpoint and
access setup depend on the workbench. See
[Host and share prepared data](../index.md#host-and-share-prepared-data) for
what a host must support, such as cross-origin requests and, for packed
row-group files, byte-range reads.
[Manifold's Celldega example](https://www.manifold.ai/resources/your-old-data-has-new-stories-to-tell)
describes running Celldega on the platform.
