"""The one table of view settings Clerk may use (celldega.clerk.settings)."""

from pathlib import Path
import re

import pytest

from celldega import clerk
from celldega.clerk import settings
from celldega.clerk.llm import RESOLVED_VIEW_KEYS, VIEW_KEYS
from celldega.clerk.prompts import SYSTEM_PROMPT
from celldega.viz import Clustergram, Landscape


WIDGETS = {"landscape": Landscape, "clustergram": Clustergram}


@pytest.mark.parametrize("name", list(WIDGETS))
def test_every_apply_state_key_has_an_entry(name) -> None:
    """A key added to a widget must be placed in the table: offered or withheld."""
    table = settings.SETTINGS[name]
    keys = [setting.key for setting in table]
    assert len(keys) == len(set(keys))
    own = {setting.key for setting in table if not setting.resolved}
    assert own == set(WIDGETS[name].APPLY_STATE_KEYS)
    for setting in table:
        if setting.text:
            assert setting.actions, f"{setting.key} is described but not offered"
        else:
            assert not setting.actions
        if not (setting.text and setting.actions and setting.views):
            assert setting.withheld, f"{setting.key} needs a reason"


def test_keys_offered_in_requests_and_views() -> None:
    assert VIEW_KEYS is settings.VIEW_KEYS
    for name in WIDGETS:
        offered = set(settings.ACTION_KEYS[name]) | set(settings.VIEW_KEYS[name])
        resolved = {s.key for s in settings.SETTINGS[name] if s.resolved}
        assert offered - resolved <= set(WIDGETS[name].APPLY_STATE_KEYS)
    # Clerk may set every setting it is told about; a view leaves out edits and
    # long name lists.
    for name in WIDGETS:
        own = {s.key for s in settings.SETTINGS[name] if not s.resolved and s.text}
        assert own <= set(settings.ACTION_KEYS[name])
    # The dataset a Landscape of several shows is the scientist's to change: a
    # request's names are checked against the dataset shown.
    untold = {s.key for s in settings.SETTINGS["landscape"] if not s.text}
    assert untold == {"dataset"}
    assert "dataset" not in settings.ACTION_KEYS["landscape"]
    assert "dataset" not in settings.VIEW_KEYS["landscape"]
    assert not {s.key for s in settings.SETTINGS["clustergram"] if not s.text}
    assert "selected_cells" not in settings.VIEW_KEYS["landscape"]
    assert "annotations" not in settings.VIEW_KEYS["clustergram"]
    assert "view" in settings.VIEW_KEYS["clustergram"]
    # An edit is not a view; a view carries display settings a caption may set.
    assert "categories" in settings.ACTION_KEYS["clustergram"]
    assert "categories" not in settings.VIEW_KEYS["clustergram"]
    assert {"sliders", "cell_attribute", "xy"} <= set(settings.VIEW_KEYS["landscape"])
    assert "dendrogram_group" in settings.ACTION_KEYS["clustergram"]
    assert "dendrogram_group" in settings.VIEW_KEYS["clustergram"]


def test_the_front_end_follows_the_same_view_keys() -> None:
    """clerk_widget.js applies cited views without a kernel, from its own copy."""
    source = Path(__file__).parents[3] / "js" / "widgets" / "clerk_widget.js"
    block = re.search(r"const VIEW_SETTINGS = \{(.*?)\n\};", source.read_text(), re.DOTALL)
    assert block
    for name in WIDGETS:
        listed = re.search(rf"{name}: \[(.*?)\]", block.group(1), re.DOTALL).group(1)
        in_js = set(re.findall(r"'([a-z_]+)'", listed))
        expected = (set(VIEW_KEYS[name]) | set(RESOLVED_VIEW_KEYS.get(name, ()))) - {
            setting.key for setting in settings.SETTINGS[name] if setting.resolved
        }
        assert in_js == expected


def test_describe_lists_settings_limits_and_names() -> None:
    plain = "\n".join(settings.describe("landscape"))
    assert '"genes": ["GENE1", "GENE2"] colors cells by genes, at most 20' in plain
    assert "in the spatial view only" in plain
    assert "Use at most one of zoom_to, view and reset_view at a time." in plain
    assert '"spatial" or "umap" or "xy"' in plain
    assert "image_source" not in plain  # only where there is a second image
    assert '"sliders": {"cell": 40' in plain and "selecting a gene sets 200; up to 600" in plain
    assert '"selected_cells": {"region": "R1"}' in plain
    assert '{"region": "R1"} frames a region from a regions lookup' in plain
    assert "{" + "spaces" + "}" not in plain

    here = "\n".join(
        settings.describe(
            "landscape",
            {
                "spaces": ["spatial", "umap"],
                "clusters": {"names": ["A", "B"], "total": 2},
                "cell_attributes": [
                    {"value": "", "label": "leiden", "kind": None},
                    {"value": "region", "label": "region", "kind": "cell"},
                    {"value": "my labels", "label": "my labels", "kind": "labels"},
                ],
                "image_sources": ["primary", "he"],
            },
        )
    )
    assert '"space" switches the view: "spatial" or "umap".' in here
    assert '"xy"' not in here
    assert '"image_source": "he"' in here
    assert "Its clusters (2): A, B" in here
    assert '"region" (a cell attribute); "my labels" (a label set)' in here

    shown_by = settings.describe(
        "landscape", {"clusters": {"names": ["x"], "total": 300, "attribute": "region"}}
    )
    # "clusters" alone names the clusters, so Clerk is told what to send with them.
    assert (
        'The categories of region (what its cells are shown by now; to name them in "clusters" '
        'or "zoom_to", send "cell_attribute": "region" too) (300): x, +299 more'
    ) in shown_by


def test_describe_the_clustergram() -> None:
    one = "\n".join(settings.describe("clustergram", {"columns": ["A", "B"]}))
    assert '"matrix"' not in one
    assert "Its columns (2, whether or not in view): A, B" in one
    assert '"categories"' in one and "(Not in a cited view.)" in one
    assert '"annotations"' in one and "labels the scientist set must stay" in one
    assert '"view": {"target": [x, y], "zoom": [x_zoom, y_zoom]}' in one
    several = "\n".join(
        settings.describe("clustergram", {"matrices": ["First", "Second"], "columns": ["A"]})
    )
    assert '"matrix": "<name>" shows one of its matrices ("First", "Second")' in several
    assert "The columns of the matrix on screen (1" in several


def test_the_prompts_come_from_the_table() -> None:
    help_text = clerk.actions_help(
        clustergram=True,
        landscape=True,
        available={"landscape": {"clusters": {"names": ["A"], "total": 1}}},
    )
    for line in (*settings.describe("clustergram"), *settings.describe("landscape")):
        if line.startswith("- "):
            assert line in help_text
    assert "Its clusters (1): A" in help_text
    assert settings.view_settings_summary() in SYSTEM_PROMPT
    for key in settings.told("landscape", "views", ("*",)):
        assert key in settings.view_settings_summary()
    assert "sliders" in settings.view_settings_summary()
    assert "selected_cells" not in settings.view_settings_summary()
