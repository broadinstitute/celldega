"""Micron-to-image transforms for a Landscape's datasets, and AWS credentials.

A Landscape draws in image pixels and reports drawn gates and neighborhoods in
microns, so it needs each dataset's ``micron_to_image_transform.csv`` (written
by ``celldega.pre``). The file is read from the dataset's DegaFiles, wherever
Python can read them: a local folder, a public URL, or a private S3 bucket
with the same ``creds`` the widget draws with.

- ``aws_creds``: temporary AWS credentials in the form the widgets take.
- ``DatasetTransforms``: each dataset's transform, read when first needed.
"""

from collections.abc import Sequence
import io
from pathlib import Path
import re
from typing import Any
from urllib.parse import unquote, urlparse
import warnings

import numpy as np
import pandas as pd


TRANSFORM_FILENAME = "micron_to_image_transform.csv"

# https://<bucket>.s3.<region>.amazonaws.com/<key> (virtual-hosted style) and
# https://s3.<region>.amazonaws.com/<bucket>/<key> (path style).
_S3_HOST = re.compile(
    r"^(?:(?P<bucket>[^/]+?)\.)?s3[.-](?:(?P<region>[a-z0-9-]+)\.)?amazonaws\.com(?:\.cn)?$"
)


def aws_creds(profile: str | None = None) -> dict[str, str]:
    """Temporary AWS credentials for a widget's ``creds``, to read a private S3 bucket.

    Takes the credentials of the kernel's own AWS session (its environment,
    shared config or instance role) and returns them in the form ``Landscape``,
    ``CellCloud`` and ``Yearbook`` take. Uses ``botocore``, which the ``aws``
    extra installs (``pip install "celldega[aws]"``) at a version that agrees
    with the rest of the environment; ``boto3`` is not needed (installing it
    separately can break the environment's ``botocore`` pin).

    The credentials expire, usually after a few hours: when tiles stop loading,
    call this again and re-create the widget. They are kept in the widget's
    state, so do not save a notebook with its widget state.

    Args:
        profile: A named profile from the AWS config, instead of the default.

    Returns:
        ``{"accessKeyId", "secretAccessKey", "sessionToken"}``, without
        ``sessionToken`` for long-lived keys.

    Raises:
        ImportError: If ``botocore`` is not installed.
        RuntimeError: If the session has no credentials.

    Example::

        creds = dega.viz.aws_creds()
        landscape = dega.viz.Landscape(
            technology="Xenium",
            base_url="https://my-bucket.s3.us-east-1.amazonaws.com/DegaFiles/section_1",
            creds=creds,
        )
    """
    try:
        import botocore.session
    except ImportError as error:
        raise ImportError('aws_creds needs botocore: pip install "celldega[aws]"') from error

    session = botocore.session.Session(profile=profile)
    credentials = session.get_credentials()
    if credentials is None:
        raise RuntimeError(
            "This kernel has no AWS credentials (none in its environment, its AWS "
            "config or an instance role)."
        )
    frozen = credentials.get_frozen_credentials()
    creds = {"accessKeyId": frozen.access_key, "secretAccessKey": frozen.secret_key}
    if frozen.token:
        creds["sessionToken"] = frozen.token
    return creds


def coerce_transform_matrix(transform: Any) -> np.ndarray:
    """A 3x3 homogeneous matrix from a 3x3 or a 2x3 affine matrix."""
    matrix = np.asarray(transform, dtype=float)
    if matrix.shape == (2, 3):
        matrix = np.vstack([matrix, [0.0, 0.0, 1.0]])
    if matrix.shape != (3, 3):
        raise ValueError("transform must be a 3x3 homogeneous matrix or a 2x3 affine matrix")
    return matrix


def _parse(text: Any) -> np.ndarray:
    return coerce_transform_matrix(pd.read_csv(text, header=None, sep=r"\s+").values)


def _s3_location(url: str) -> tuple[str, str, str | None] | None:
    """``(bucket, key, region)`` of an S3 URL (``s3://`` or ``https://``), else None."""
    parsed = urlparse(url)
    if parsed.scheme == "s3":
        return parsed.netloc, unquote(parsed.path.lstrip("/")), None
    if parsed.scheme not in ("http", "https"):
        return None
    match = _S3_HOST.match(parsed.netloc)
    if not match:
        return None
    path = unquote(parsed.path.lstrip("/"))
    region = match.group("region")
    if match.group("bucket"):
        return match.group("bucket"), path, region
    bucket, _, key = path.partition("/")
    return bucket, key, region


def _read_s3(bucket: str, key: str, region: str | None, creds: dict) -> np.ndarray:
    import botocore.session

    client = botocore.session.Session().create_client(
        "s3",
        region_name=region or creds.get("region") or "us-east-1",
        aws_access_key_id=creds.get("accessKeyId"),
        aws_secret_access_key=creds.get("secretAccessKey"),
        aws_session_token=creds.get("sessionToken"),
    )
    body = client.get_object(Bucket=bucket, Key=key)["Body"].read()
    return _parse(io.BytesIO(body))


def read_transform(source: Any, creds: dict | None = None) -> np.ndarray:
    """Read a ``micron_to_image_transform.csv``.

    Args:
        source: The file, or the DegaFiles folder that holds it: a local path,
            a URL, or an S3 location (``s3://`` or its ``https://`` URL).
        creds: A widget's AWS ``creds``, to read a private S3 bucket.

    Returns:
        The 3x3 transform.

    Raises:
        Exception: Whatever reading raised (the file is missing, the request was
            refused, the bucket is private).
    """
    text = str(source)
    if not text.rstrip("/").endswith(".csv"):
        text = f"{text.rstrip('/')}/{TRANSFORM_FILENAME}"
    s3 = _s3_location(text)
    if s3 and creds and creds.get("accessKeyId"):
        return _read_s3(*s3, creds)
    return _parse(text)


def _is_path(value: Any) -> bool:
    return isinstance(value, str | Path)


def _as_matrix(value: Any) -> np.ndarray | None:
    """A matrix when `value` is one (not a path, not a list of several)."""
    if _is_path(value):
        return None
    try:
        return coerce_transform_matrix(value)
    except (TypeError, ValueError):
        return None


class DatasetTransforms:
    """Each of a Landscape's datasets' micron-to-image transform.

    The first dataset's is read at once (it is the dataset shown first); the
    others when first needed, so a Landscape of many datasets does not wait on
    one request per dataset. A transform that cannot be read is the identity,
    with a warning that says what that does to drawn shapes.

    Args:
        urls: Each dataset's DegaFiles URL.
        transform: None to read each dataset's own file; a matrix (3x3, or 2x3
            affine) or the path of a transform file (or of the DegaFiles folder
            holding it) for every dataset; or a list with one of those per
            dataset.
        creds: The widget's AWS ``creds``, to read a private S3 bucket.
        scale: A factor applied to every transform (``image_scale``).
        labels: Each dataset's name, for the warning.
    """

    def __init__(
        self,
        urls: Sequence[str],
        transform: Any = None,
        creds: dict | None = None,
        scale: float | None = None,
        labels: Sequence[str] | None = None,
    ):
        self._creds = creds or None
        self._scale = None if scale is None else float(scale)
        self._labels = list(labels or [])
        count = max(1, len(urls))
        self._sources = self._per_dataset(transform, list(urls) or [""], count)
        self._matrices: dict[int, np.ndarray] = {}
        self._inverses: dict[int, np.ndarray] = {}

    @staticmethod
    def _per_dataset(transform: Any, urls: list, count: int) -> list:
        if transform is None:
            return urls
        if _is_path(transform):
            return [transform] * count
        matrix = _as_matrix(transform)
        if matrix is not None:
            return [matrix] * count
        if not isinstance(transform, Sequence | np.ndarray):
            raise ValueError("transform must be a 3x3 homogeneous matrix or a 2x3 affine matrix")
        given = list(transform)
        if len(given) != count:
            raise ValueError(
                f"transform lists {len(given)} transforms for {count} "
                f"dataset{'s' if count != 1 else ''}: give one matrix or path for all "
                "of them, or a list with one per dataset."
            )
        sources = []
        for each in given:
            if _is_path(each):
                sources.append(each)
            else:
                sources.append(coerce_transform_matrix(each))
        return sources

    def __len__(self) -> int:
        return len(self._sources)

    def _label(self, index: int) -> str:
        if len(self._sources) < 2:
            return ""
        name = self._labels[index] if index < len(self._labels) else f"dataset {index + 1}"
        return f" of {name}"

    def _index(self, dataset: Any) -> int:
        try:
            index = int(dataset)
        except (TypeError, ValueError):
            return 0
        return index if 0 <= index < len(self._sources) else 0

    def matrix(self, dataset: Any = 0) -> np.ndarray:
        """A dataset's transform (microns to image pixels); the identity when
        it cannot be read, with a warning."""
        index = self._index(dataset)
        if index in self._matrices:
            return self._matrices[index]
        source = self._sources[index]
        if isinstance(source, np.ndarray):
            matrix = source
        else:
            try:
                matrix = read_transform(source, self._creds)
            # Any failure to read falls back, and the warning says why.
            except Exception as error:
                matrix = np.eye(3)
                private = (
                    ""
                    if self._creds
                    else " (for a private S3 bucket, give the widget creds, "
                    "e.g. creds=dega.viz.aws_creds())"
                )
                warnings.warn(
                    f"Could not read the micron-to-image transform{self._label(index)} "
                    f"at {str(source).rstrip('/')}: {type(error).__name__}: {error}. "
                    "Using the identity, so drawn gates and neighborhoods (nbhd, "
                    "nbhd_polygons) will be in image pixels, not microns, and "
                    "neighborhoods passed in microns will be drawn in the wrong place. "
                    f"Pass transform=: a matrix, or the path of a {TRANSFORM_FILENAME} "
                    f"Python can read, one per dataset in a list{private}.",
                    stacklevel=3,
                )
        if self._scale is not None:
            scale = np.diag([self._scale, self._scale, 1.0])
            matrix = scale @ matrix
        self._matrices[index] = matrix
        return matrix

    def inverse(self, dataset: Any = 0) -> np.ndarray:
        """A dataset's inverse transform (image pixels to microns)."""
        index = self._index(dataset)
        if index not in self._inverses:
            try:
                self._inverses[index] = np.linalg.inv(self.matrix(index))
            except np.linalg.LinAlgError as error:
                self._inverses[index] = np.eye(3)
                warnings.warn(
                    f"Matrix inversion failed for the transform{self._label(index)}: {error}. "
                    "Using identity matrix as fallback.",
                    stacklevel=3,
                )
        return self._inverses[index]
