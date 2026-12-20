"""The Landscape's ``tissue_border`` and ``mini_map`` options."""

import geopandas as gpd
import numpy as np
import pytest
from shapely.geometry import MultiPolygon, Polygon

from celldega.viz import Landscape


def _square(x0=0, y0=0, side=100):
    return Polygon([(x0, y0), (x0 + side, y0), (x0 + side, y0 + side), (x0, y0 + side)])


def test_defaults():
    widget = Landscape(transform=np.eye(3))
    assert widget.tissue_border is True
    assert widget.tissue_border_rings == []
    assert widget.mini_map == "auto"


def test_off_and_mini_map_modes():
    widget = Landscape(transform=np.eye(3), tissue_border=False, mini_map="ON")
    assert widget.tissue_border is False
    assert widget.mini_map == "on"
    with pytest.raises(Exception, match="mini_map"):
        Landscape(transform=np.eye(3), mini_map="sometimes")


def test_geometry_is_sent_as_rings_in_image_coordinates():
    # Microns to image pixels: twice the size, moved by (10, 20).
    transform = np.array([[2.0, 0, 10], [0, 2.0, 20], [0, 0, 1]])
    tissue = Polygon(
        _square().exterior.coords,
        holes=[_square(40, 40, 20).exterior.coords],
    )
    widget = Landscape(transform=transform, tissue_border=tissue)
    assert widget.tissue_border is True
    (given,) = widget.tissue_border_rings
    assert given["dataset"] == 0
    outer, hole = given["rings"]
    assert sorted(map(tuple, outer)) == [(10, 20), (10, 220), (210, 20), (210, 220)]
    # The hole is a ring of its own, and rings are not closed by a repeated point.
    assert sorted(map(tuple, hole)) == [(90, 100), (90, 140), (130, 100), (130, 140)]


def test_geodataframe_with_several_pieces():
    gdf = gpd.GeoDataFrame(geometry=[MultiPolygon([_square(), _square(300, 0, 50)])])
    widget = Landscape(transform=np.eye(3), tissue_border=gdf)
    assert len(widget.tissue_border_rings[0]["rings"]) == 2


def test_rejects_what_is_not_geometry():
    with pytest.raises(TypeError, match="tissue_border"):
        Landscape(transform=np.eye(3), tissue_border="outline")
