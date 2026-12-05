"""A Landscape on a SpatialData store with a spatial index (SpatialData RFC 3 and RFC 4)."""

import json
import warnings

import numpy as np
import pytest

from celldega.viz import Landscape
from celldega.viz._spatial_index import (
    RFC3_SPEC_URL,
    RFC4_SPEC_URL,
    affine_from_transform,
    spatial_index_transform,
    split_store_options,
)


SCALE_TO_GLOBAL = {
    "type": "scale",
    "scale": [4.7, 4.7],
    "input": {"name": "xy", "axes": [{"name": "x"}, {"name": "y"}]},
    "output": {"name": "global", "axes": [{"name": "x"}, {"name": "y"}]},
}


def write_store(path, shapes=None, points=None):
    """A store with only the root zarr.json and its consolidated metadata."""
    nodes = {"images/morphology": {"attributes": {}}}
    for name, transforms in (shapes or {}).items():
        nodes[f"shapes/{name}"] = {
            "attributes": {
                "zarr_conventions": [{"spec_url": RFC4_SPEC_URL}],
                "coordinateTransformations": transforms,
            }
        }
    for name, transforms in (points or {}).items():
        nodes[f"points/{name}"] = {
            "attributes": {
                "zarr_conventions": [{"spec_url": RFC3_SPEC_URL}],
                "coordinateTransformations": transforms,
            }
        }
    path.mkdir(parents=True)
    root = {"node_type": "group", "consolidated_metadata": {"metadata": nodes}}
    (path / "zarr.json").write_text(json.dumps(root))
    return path


def test_split_store_options():
    assert split_store_options("https://h/d.zarr#cluster=leiden&max_points=3") == (
        "https://h/d.zarr",
        {"cluster": "leiden", "max_points": "3"},
    )
    assert split_store_options("data/DegaFiles") == ("data/DegaFiles", {})


def test_affine_from_transform_follows_the_named_input_axes():
    scale_yx = {"type": "scale", "scale": [2.0, 3.0], "input": {"axes": ["y", "x"]}}
    np.testing.assert_allclose(
        affine_from_transform(scale_yx, ["x", "y"]), np.diag([3.0, 2.0, 1.0])
    )

    sequence = {
        "type": "sequence",
        "transformations": [
            {"type": "scale", "scale": [2.0, 4.0]},
            {"type": "translation", "translation": [10.0, 20.0]},
        ],
    }
    matrix = affine_from_transform(sequence, ["x", "y"])
    np.testing.assert_allclose(matrix @ [1.0, 1.0, 1.0], [12.0, 24.0, 1.0])

    affine = {"type": "affine", "affine": [[0.0, 1.0, 5.0], [1.0, 0.0, 6.0], [0.0, 0.0, 1.0]]}
    np.testing.assert_allclose(
        affine_from_transform(affine, ["x", "y"]) @ [1.0, 2.0, 1.0], [7.0, 7.0, 1.0]
    )

    with pytest.raises(ValueError, match="not supported"):
        affine_from_transform({"type": "displacements"}, ["x", "y"])


def test_spatial_index_transform_takes_the_shapes_transform_to_global(tmp_path):
    other = {**SCALE_TO_GLOBAL, "scale": [9.0, 9.0], "output": {"name": "aligned"}}
    store = write_store(
        tmp_path / "s.zarr",
        shapes={"cell_boundaries": [other, SCALE_TO_GLOBAL], "nuclei": []},
        points={"transcripts": [{**SCALE_TO_GLOBAL, "scale": [2.0, 2.0]}]},
    )

    np.testing.assert_allclose(spatial_index_transform(str(store)), np.diag([4.7, 4.7, 1.0]))
    # the fragment chooses the element; an element without transformations is the identity
    np.testing.assert_allclose(spatial_index_transform(f"{store}#shapes=nuclei"), np.eye(3))
    with pytest.raises(ValueError, match="no element"):
        spatial_index_transform(f"{store}#shapes=missing")


def test_spatial_index_transform_falls_back_to_the_points_and_to_none(tmp_path):
    points_only = write_store(tmp_path / "p.zarr", points={"transcripts": [SCALE_TO_GLOBAL]})
    np.testing.assert_allclose(spatial_index_transform(str(points_only)), np.diag([4.7, 4.7, 1.0]))

    plain = write_store(tmp_path / "plain.zarr")
    assert spatial_index_transform(str(plain)) is None
    assert spatial_index_transform(str(tmp_path / "missing.zarr")) is None
    assert spatial_index_transform("data/DegaFiles") is None


def test_landscape_on_a_store_uses_its_transform_without_a_warning(tmp_path):
    store = write_store(tmp_path / "s.zarr", shapes={"cell_boundaries": [SCALE_TO_GLOBAL]})
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        landscape = Landscape(base_url=f"{store}#cluster=leiden", technology="Xenium")

    np.testing.assert_allclose(landscape._transformation_matrix, np.diag([4.7, 4.7, 1.0]))
    assert landscape.base_url == f"{store}#cluster=leiden"


def test_landscape_strips_the_fragment_before_looking_for_the_dega_transform(tmp_path):
    store = tmp_path / "old.zarr"
    store.mkdir()
    np.savetxt(store / "micron_to_image_transform.csv", np.diag([2.0, 2.0, 1.0]))

    landscape = Landscape(base_url=f"{store}#points=transcripts", technology="Xenium")

    np.testing.assert_allclose(landscape._transformation_matrix, np.diag([2.0, 2.0, 1.0]))
