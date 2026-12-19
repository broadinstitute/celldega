"""A Landscape's micron-to-image transform: where it is read from, one per
dataset in a group landscape, and what is said when it cannot be read."""

import types
import warnings

import geopandas as gpd
import numpy as np
import pytest
from shapely.geometry import Polygon


try:
    import celldega as dega
    from celldega.viz import Landscape, _transforms
    from celldega.viz._transforms import DatasetTransforms, read_transform
except Exception as e:  # pragma: no cover - if deps missing skip
    pytest.skip(f"celldega modules unavailable: {e}", allow_module_level=True)


SQUARE = Polygon([(0, 0), (10, 0), (10, 10), (0, 10)])


def _scale(factor: float) -> np.ndarray:
    return np.diag([factor, factor, 1.0])


def _dega_files(root, name: str, factor: float) -> str:
    """A DegaFiles folder holding only its transform."""
    folder = root / name
    folder.mkdir(parents=True)
    np.savetxt(folder / "micron_to_image_transform.csv", _scale(factor), fmt="%g")
    return str(folder)


def _corner(geometry) -> tuple[float, float]:
    """The square's far corner."""
    return geometry.bounds[2], geometry.bounds[3]


def _feature(scale: float, **properties) -> dict:
    side = 10 * scale
    ring = [[0, 0], [side, 0], [side, side], [0, side], [0, 0]]
    return {
        "type": "Feature",
        "geometry": {"type": "Polygon", "coordinates": [ring]},
        "properties": {"name": "drawn", **properties},
    }


# --- where the transform comes from ------------------------------------------


def test_each_datasets_transform_is_read_from_its_dega_files(tmp_path) -> None:
    urls = [_dega_files(tmp_path, "a", 2), _dega_files(tmp_path, "b", 4)]
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        landscape = Landscape(technology="Xenium", base_url=urls)

    np.testing.assert_allclose(landscape._transforms.matrix(0), _scale(2))
    np.testing.assert_allclose(landscape._transforms.matrix(1), _scale(4))
    np.testing.assert_allclose(landscape._transformation_matrix, _scale(2))
    np.testing.assert_allclose(landscape._inv_transform, _scale(0.5))


def test_only_the_first_dataset_is_read_at_once(tmp_path, monkeypatch) -> None:
    """A Landscape of many datasets does not wait on a request per dataset."""
    urls = [_dega_files(tmp_path, name, 2) for name in "abc"]
    read = []
    monkeypatch.setattr(
        _transforms,
        "read_transform",
        lambda source, creds=None: read.append(source) or _scale(2),
    )
    landscape = Landscape(technology="Xenium", base_url=urls)
    assert read == [urls[0]]
    landscape._transforms.matrix(2)
    landscape._transforms.matrix(2)
    assert read == [urls[0], urls[2]]


@pytest.mark.parametrize("as_folder", [True, False])
def test_transform_takes_a_path_python_can_read(tmp_path, as_folder) -> None:
    """base_url is one only the browser resolves (Jupyter's /files/)."""
    folder = _dega_files(tmp_path, "mounted", 3)
    path = folder if as_folder else f"{folder}/micron_to_image_transform.csv"
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        landscape = Landscape(
            technology="Xenium", base_url="/files/workbench/section", transform=path
        )
    np.testing.assert_allclose(landscape._transformation_matrix, _scale(3))


def test_transform_takes_one_per_dataset(tmp_path) -> None:
    folder = _dega_files(tmp_path, "b", 4)
    landscape = Landscape(
        technology="Xenium",
        base_url=["/files/a", "/files/b", "/files/c"],
        transform=[_scale(2), folder, [[5, 0, 0], [0, 5, 0]]],
    )
    for index, factor in enumerate([2, 4, 5]):
        np.testing.assert_allclose(landscape._transforms.matrix(index), _scale(factor))


def test_one_matrix_is_every_datasets(tmp_path) -> None:
    """Three datasets and a 3x3 matrix: one matrix, not three transforms."""
    landscape = Landscape(
        technology="Xenium",
        base_url=["/files/a", "/files/b", "/files/c"],
        transform=[[2, 0, 0], [0, 2, 0], [0, 0, 1]],
    )
    for index in range(3):
        np.testing.assert_allclose(landscape._transforms.matrix(index), _scale(2))


def test_a_list_of_the_wrong_length_is_refused() -> None:
    with pytest.raises(ValueError, match="2 transforms for 3 datasets"):
        Landscape(
            technology="Xenium",
            base_url=["/files/a", "/files/b", "/files/c"],
            transform=[_scale(2), _scale(3)],
        )


def test_image_scale_applies_to_every_dataset(tmp_path) -> None:
    urls = [_dega_files(tmp_path, "a", 2), _dega_files(tmp_path, "b", 4)]
    landscape = Landscape(technology="Xenium", base_url=urls, image_scale=0.5)
    np.testing.assert_allclose(landscape._transforms.matrix(0), _scale(1))
    np.testing.assert_allclose(landscape._transforms.matrix(1), _scale(2))


# --- a transform that cannot be read ------------------------------------------


def test_the_warning_says_shapes_will_be_in_pixels_and_how_to_fix_it() -> None:
    with pytest.warns(UserWarning) as caught:
        landscape = Landscape(technology="Xenium", base_url="/files/workbench/section")

    np.testing.assert_allclose(landscape._transformation_matrix, np.eye(3))
    message = str(caught[0].message)
    assert "/files/workbench/section/micron_to_image_transform.csv" in message
    assert "image pixels, not microns" in message
    assert "Pass transform=" in message
    assert "aws_creds" in message
    # The warning points at the user's line, not inside Celldega.
    assert caught[0].filename == __file__


def test_the_warning_names_the_dataset_of_several(tmp_path) -> None:
    urls = [_dega_files(tmp_path, "a", 2), "/files/missing"]
    landscape = Landscape(technology="Xenium", base_url=urls, dataset_names=["A", "B"])
    with pytest.warns(UserWarning, match="transform of B at /files/missing"):
        landscape._transforms.matrix(1)


# --- private S3 buckets ---------------------------------------------------------


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        (
            "https://my-bucket.s3.us-west-2.amazonaws.com/research/p 1/DegaFiles/s1/x.csv",
            ("my-bucket", "research/p 1/DegaFiles/s1/x.csv", "us-west-2"),
        ),
        (
            "https://my-bucket.s3.amazonaws.com/DegaFiles/x.csv",
            ("my-bucket", "DegaFiles/x.csv", None),
        ),
        (
            "https://s3.eu-west-1.amazonaws.com/my-bucket/DegaFiles/x.csv",
            ("my-bucket", "DegaFiles/x.csv", "eu-west-1"),
        ),
        ("s3://my-bucket/DegaFiles/x.csv", ("my-bucket", "DegaFiles/x.csv", None)),
        ("https://huggingface.co/datasets/a/b/resolve/main/x.csv", None),
        ("/local/DegaFiles/x.csv", None),
    ],
)
def test_s3_urls_are_recognized(url, expected) -> None:
    assert _transforms._s3_location(url.replace("p 1", "p%201")) == expected


def test_a_private_bucket_is_read_with_the_widgets_creds(monkeypatch) -> None:
    asked = {}

    def read_s3(bucket, key, region, creds):
        asked.update(bucket=bucket, key=key, region=region, creds=creds)
        return _scale(7)

    monkeypatch.setattr(_transforms, "_read_s3", read_s3)
    creds = {"accessKeyId": "AKIA", "secretAccessKey": "secret", "sessionToken": "token"}
    url = "https://my-bucket.s3.us-west-2.amazonaws.com/research/DegaFiles/section_1"
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        landscape = Landscape(technology="Xenium", base_url=url, creds=creds)

    np.testing.assert_allclose(landscape._transformation_matrix, _scale(7))
    assert asked == {
        "bucket": "my-bucket",
        "key": "research/DegaFiles/section_1/micron_to_image_transform.csv",
        "region": "us-west-2",
        "creds": creds,
    }


def test_read_s3_signs_with_the_creds(monkeypatch) -> None:
    botocore_session = pytest.importorskip("botocore.session")
    made = {}

    class Client:
        def get_object(self, **kwargs):
            made["object"] = kwargs
            return {"Body": types.SimpleNamespace(read=lambda: b"2 0 0\n0 2 0\n0 0 1\n")}

    def create_client(self, service, **kwargs):
        made["client"] = (service, kwargs)
        return Client()

    monkeypatch.setattr(botocore_session.Session, "create_client", create_client)
    matrix = read_transform(
        "s3://my-bucket/DegaFiles/s1",
        {"accessKeyId": "AKIA", "secretAccessKey": "secret", "sessionToken": "token"},
    )

    np.testing.assert_allclose(matrix, _scale(2))
    assert made["object"] == {
        "Bucket": "my-bucket",
        "Key": "DegaFiles/s1/micron_to_image_transform.csv",
    }
    assert made["client"] == (
        "s3",
        {
            "region_name": "us-east-1",
            "aws_access_key_id": "AKIA",
            "aws_secret_access_key": "secret",
            "aws_session_token": "token",
        },
    )


def test_aws_creds_are_in_the_form_the_widgets_take(monkeypatch) -> None:
    botocore_session = pytest.importorskip("botocore.session")
    frozen = types.SimpleNamespace(access_key="AKIA", secret_key="secret", token="token")
    monkeypatch.setattr(
        botocore_session.Session,
        "get_credentials",
        lambda self: types.SimpleNamespace(get_frozen_credentials=lambda: frozen),
    )
    assert dega.viz.aws_creds() == {
        "accessKeyId": "AKIA",
        "secretAccessKey": "secret",
        "sessionToken": "token",
    }

    frozen.token = None
    assert dega.viz.aws_creds() == {"accessKeyId": "AKIA", "secretAccessKey": "secret"}


def test_aws_creds_without_a_session_says_so(monkeypatch) -> None:
    botocore_session = pytest.importorskip("botocore.session")
    monkeypatch.setattr(botocore_session.Session, "get_credentials", lambda self: None)
    with pytest.raises(RuntimeError, match="no AWS credentials"):
        dega.viz.aws_creds()


# --- shapes in a group landscape -----------------------------------------------


def test_a_shape_drawn_on_a_dataset_comes_back_in_that_datasets_microns(tmp_path) -> None:
    urls = [_dega_files(tmp_path, "a", 2), _dega_files(tmp_path, "b", 4)]
    landscape = Landscape(technology="Xenium", base_url=urls, nbhd_edit=True)

    # The front end stamps a drawn shape with the dataset in focus.
    landscape.nbhd_geojson = {
        "type": "FeatureCollection",
        "features": [_feature(2, name="on_a", dataset=0), _feature(4, name="on_b", dataset=1)],
    }

    frame = landscape.nbhd_polygons.set_index("name")
    assert _corner(frame.loc["on_a", "geometry"]) == (10, 10)
    assert _corner(frame.loc["on_b", "geometry"]) == (10, 10)
    assert frame["dataset"].tolist() == [0, 1]


def test_a_shape_without_a_dataset_is_the_first_datasets(tmp_path) -> None:
    urls = [_dega_files(tmp_path, "a", 2), _dega_files(tmp_path, "b", 4)]
    landscape = Landscape(technology="Xenium", base_url=urls, nbhd_edit=True)
    landscape.nbhd_geojson = {"type": "FeatureCollection", "features": [_feature(2)]}
    assert _corner(landscape.nbhd_polygons.geometry.iloc[0]) == (10, 10)


def test_neighborhoods_given_per_dataset_are_drawn_with_its_transform(tmp_path) -> None:
    urls = [_dega_files(tmp_path, "a", 2), _dega_files(tmp_path, "b", 4)]
    nbhd = gpd.GeoDataFrame(
        {"name": ["on_a", "on_b"], "dataset": [0, 1]}, geometry=[SQUARE, SQUARE]
    )
    landscape = Landscape(technology="Xenium", base_url=urls, nbhd=nbhd)

    drawn = {
        feature["properties"]["name"]: feature for feature in landscape.nbhd_geojson["features"]
    }
    assert drawn["on_a"]["geometry"]["coordinates"][0][2] == [20.0, 20.0]
    assert drawn["on_b"]["geometry"]["coordinates"][0][2] == [40.0, 40.0]
    assert drawn["on_b"]["properties"]["dataset"] == 1
    # And back to microns, each with its own dataset's transform.
    frame = landscape.nbhd_polygons.set_index("name")
    assert _corner(frame.loc["on_b", "geometry"]) == (10, 10)


def test_one_dataset_has_no_dataset_column(tmp_path) -> None:
    url = _dega_files(tmp_path, "a", 2)
    nbhd = gpd.GeoDataFrame({"name": ["n"]}, geometry=[SQUARE])
    landscape = Landscape(technology="Xenium", base_url=url, nbhd=nbhd)
    assert "dataset" not in landscape.nbhd_geojson["features"][0]["properties"]
    assert "dataset" not in landscape.nbhd_polygons
    assert _corner(landscape.nbhd_polygons.geometry.iloc[0]) == (10, 10)


def test_dataset_transforms_alone() -> None:
    transforms = DatasetTransforms(["u"], _scale(2))
    assert len(transforms) == 1
    np.testing.assert_allclose(transforms.inverse(0), _scale(0.5))
    # An index out of range is the first dataset's.
    np.testing.assert_allclose(transforms.matrix(5), _scale(2))
