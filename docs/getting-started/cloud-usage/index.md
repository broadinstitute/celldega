# Cloud Usage

Celldega runs in cloud notebook environments as it does on your own machine.
Install it from PyPI (`pip install celldega`) into the notebook's environment;
the visualizations render in services that support the Jupyter Widgets
protocol. The browser loads Landscape data directly from its URL, so prepared
data can stay in the cloud.

| Platform | Guide |
| --- | --- |
| [Manifold](#manifold) | [Celldega on Manifold](manifold.md) |
| [Terra.bio](#terrabio) | [STP Segmentation Usage on Terra.bio](terra-segmentation.md) |
| [Google Colab and marimo molab](#other-cloud-notebooks) | [Try It Online](../index.md#try-it-online) |

## Manifold

[Manifold.ai](https://www.manifold.ai/) is an AI-powered cloud platform for
life sciences research. The Broad Institute's Manifold site provides a Celldega
environment: JupyterLab with Celldega installed. See
[Celldega on Manifold](manifold.md) for creating the environment in your
workbench, running the notebook prepared for your data, updating Celldega, and
downloading your data.

## Terra.bio

[Terra.bio](https://terra.bio/) is a cloud-based compute and data storage
platform that is being developed by the
[Broad Institute of MIT and Harvard](https://www.broadinstitute.org). We are
utilizing Terra.bio to help
[Spatial Technology Platform](https://www.broadinstitute.org/spatial-technology-platform)
clients access, analyze, and visualize their spatial transcriptomics data.
[STP Segmentation Usage on Terra.bio](terra-segmentation.md) describes running
the platform's cell segmentation workflows in a Terra workspace.

## Other cloud notebooks

Celldega also runs in hosted notebook services such as
[Google Colab](https://colab.research.google.com/) and
[molab](https://molab.marimo.io/), [marimo](https://marimo.io/)'s cloud
notebooks. [Try It Online](../index.md#try-it-online) links to notebooks that
open a prepared dataset without any installation.

## Data in the cloud

Landscape reads DegaFiles through the browser, so `base_url` must be an
HTTP(S) URL that the browser can read. A path such as `s3://bucket/prefix` is
not a `base_url`; use the corresponding HTTP(S) endpoint. See
[Host and share prepared data](../index.md#host-and-share-prepared-data) for
the hosting options, including cloud object-storage buckets, and what a host
must support.
