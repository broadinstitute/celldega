"""Tours: stops over a Landscape, given (``tour=``) or made (``tour_edit=True``)."""

import json
import warnings

import ipywidgets
import pytest


try:
    from celldega.viz import Landscape
    from celldega.viz.tours import (
        DEFAULT_DIR,
        TOUR_VERSION,
        data_url,
        empty_tour,
        read_tour,
        tour_path,
        validate_tour,
        write_tour,
    )
except Exception as e:  # pragma: no cover - skip if deps missing
    pytest.skip(f"celldega modules unavailable: {e}", allow_module_level=True)

URL = "https://example.com/data"


def _landscape(**kwargs):
    kwargs.setdefault("base_url", URL)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        return Landscape(**kwargs)


def _stop(caption="A caption", x=100.0, **more):
    return {
        "caption": caption,
        "details": "",
        "state": {"space": "spatial", "view": {"target": [x, 0, 0], "zoom": -2}},
        **more,
    }


def _tour(name="glomeruli", base_url=URL, stops=None, **more):
    return {
        "celldega_tour": TOUR_VERSION,
        "name": name,
        "source": {
            "widget": "Landscape",
            "options": {"base_url": base_url, "technology": "Xenium"},
            "base_url": base_url,
        },
        "identity": {"cells": {"count": 3, "hash": "abc"}},
        "stops": [_stop()] if stops is None else stops,
        **more,
    }


def _sent(landscape):
    """What the widget sends the browser, as a list filled when it does."""
    sent = []
    landscape.send = lambda content, buffers=None: sent.append(content)
    return sent


# --- the tour and tour_edit table ---------------------------------------------------


def test_a_tour_to_give_is_read_from_its_file(tmp_path):
    write_tour(_tour(), tmp_path / "glomeruli.json")
    landscape = _landscape(tour="glomeruli", tour_dir=tmp_path)
    assert landscape.tour_edit is False
    assert landscape.tour["name"] == "glomeruli"
    assert [stop["caption"] for stop in landscape.tour["stops"]] == ["A caption"]
    assert landscape.tour_unsaved is False


def test_a_tour_to_give_without_a_file_says_how_to_make_it(tmp_path):
    with pytest.raises(FileNotFoundError, match="tour_edit=True"):
        _landscape(tour="glomeruli", tour_dir=tmp_path)


def test_a_tour_to_make_is_read_from_its_file(tmp_path):
    write_tour(_tour(), tmp_path / "glomeruli.json")
    landscape = _landscape(tour="glomeruli", tour_dir=tmp_path, tour_edit=True)
    assert landscape.tour_edit is True
    assert len(landscape.tour["stops"]) == 1


def test_a_tour_to_make_without_a_file_starts_empty(tmp_path):
    landscape = _landscape(tour="glomeruli", tour_dir=tmp_path, tour_edit=True)
    assert landscape.tour == empty_tour("glomeruli")
    # Its file is written on the first Save, not before.
    assert not (tmp_path / "glomeruli.json").exists()


def test_a_tour_is_a_name_a_path_or_a_record(tmp_path):
    assert tour_path("glomeruli") == pytest.importorskip("pathlib").Path(
        DEFAULT_DIR, "glomeruli.json"
    )
    assert tour_path("glomeruli", tmp_path) == tmp_path / "glomeruli.json"
    assert tour_path(tmp_path / "x.json", "elsewhere") == tmp_path / "x.json"
    assert tour_path("tours/x.JSON") == pytest.importorskip("pathlib").Path("tours/x.JSON")
    with pytest.raises(ValueError, match="name or the path"):
        tour_path("tours/x")

    file = write_tour(_tour(name="by path"), tmp_path / "elsewhere" / "kidney.json")
    assert _landscape(tour=file).tour["name"] == "by path"
    assert _landscape(tour=str(file)).tour["name"] == "by path"
    assert _landscape(tour=_tour(name="a record")).tour["name"] == "a record"
    assert _landscape().tour == {}


def test_the_tour_is_in_the_state_the_widget_opens_with(tmp_path, monkeypatch):
    """The front end reads the tour as it first draws (see test_opening_state)."""
    states = {}
    original = ipywidgets.Widget.open

    def open_and_record(self):
        if self.comm is None:
            states[type(self).__name__] = self.get_state()
        original(self)

    monkeypatch.setattr(ipywidgets.Widget, "open", open_and_record)
    write_tour(_tour(), tmp_path / "glomeruli.json")
    _landscape(tour="glomeruli", tour_dir=tmp_path, tour_edit=True)
    opened = states["Landscape"]
    assert opened["tour_edit"] is True
    assert opened["tour_data"]["name"] == "glomeruli"


def test_tour_edit_switches_without_a_new_landscape(tmp_path):
    landscape = _landscape(tour="glomeruli", tour_dir=tmp_path, tour_edit=True)
    # The draft the browser keeps as the tour is made.
    landscape.tour_data = {**empty_tour("glomeruli"), "stops": [_stop()]}
    landscape.tour_edit = False
    assert len(landscape.tour["stops"]) == 1
    landscape.tour_edit = True
    assert len(landscape.tour["stops"]) == 1


def test_another_tour_can_be_shown_later(tmp_path):
    write_tour(_tour(name="glomeruli"), tmp_path / "glomeruli.json")
    write_tour(_tour(name="tubules", stops=[_stop("a"), _stop("b")]), tmp_path / "tubules.json")
    landscape = _landscape(tour="glomeruli", tour_dir=tmp_path)
    landscape.tour_unsaved = True
    landscape.tour = "tubules"
    assert landscape.tour["name"] == "tubules"
    assert landscape.tour_unsaved is False
    landscape.tour = None
    assert landscape.tour == {}


# --- saving --------------------------------------------------------------------------


def test_save_writes_the_tour_and_answers_with_its_path(tmp_path):
    landscape = _landscape(tour="glomeruli", tour_dir=tmp_path, tour_edit=True)
    sent = _sent(landscape)
    tour = {**empty_tour("glomeruli"), "stops": [_stop("Podocytes ring each glomerulus")]}
    landscape._on_tour_msg(landscape, {"event": "tour_save", "id": 3, "tour": tour}, [])

    file = tmp_path / "glomeruli.json"
    assert sent == [{"event": "tour_saved", "id": 3, "path": str(file)}]
    saved = json.loads(file.read_text())
    assert saved["stops"][0]["caption"] == "Podocytes ring each glomerulus"
    assert saved["author"] == "you"
    assert saved["created"] == saved["updated"]
    assert "celldega_version" in saved
    # What was saved opens again.
    assert _landscape(tour="glomeruli", tour_dir=tmp_path).tour["stops"] == tour["stops"]


def test_a_tour_that_cannot_be_saved_says_why(tmp_path):
    landscape = _landscape(tour="glomeruli", tour_dir=tmp_path, tour_edit=True)
    sent = _sent(landscape)
    landscape._on_tour_msg(
        landscape, {"event": "tour_save", "id": 1, "tour": {"stops": [{"caption": "x"}]}}, []
    )
    assert sent[0]["event"] == "tour_error"
    assert sent[0]["id"] == 1
    assert "celldega_tour" in sent[0]["error"]
    assert not (tmp_path / "glomeruli.json").exists()
    # Other messages are not the tour's.
    landscape._on_tour_msg(landscape, {"event": "pic", "id": 2}, [])
    assert len(sent) == 1


def test_save_tour_writes_the_draft_from_python(tmp_path):
    landscape = _landscape(tour="glomeruli", tour_dir=tmp_path, tour_edit=True)
    landscape.tour_data = {**empty_tour("glomeruli"), "stops": [_stop()]}
    assert landscape.save_tour() == tmp_path / "glomeruli.json"
    assert landscape.save_tour(tmp_path / "copy.json") == tmp_path / "copy.json"
    assert read_tour(tmp_path / "copy.json")["stops"] == [_stop()]


def test_the_file_is_stable_json(tmp_path):
    """Keys in one order and indented, so tours compare well in git."""
    scrambled = {
        "stops": [
            {"thumbnail": "data:image/png;base64,AAAA", "state": {"b": 1, "a": 2}, "caption": "x"}
        ],
        "identity": {"cells": {"count": 1}},
        "extra": True,
        "name": "glomeruli",
        "celldega_tour": TOUR_VERSION,
    }
    file = write_tour(scrambled, tmp_path / "glomeruli.json")
    text = file.read_text()
    saved = json.loads(text)
    assert list(saved) == [
        "celldega_tour",
        "name",
        "author",
        "created",
        "updated",
        "celldega_version",
        "identity",
        "extra",
        "stops",
    ]
    assert list(saved["stops"][0]) == ["caption", "state", "thumbnail"]
    # A stop's own settings keep the order the browser gave them in.
    assert list(saved["stops"][0]["state"]) == ["b", "a"]
    assert text.startswith('{\n  "celldega_tour": 1,\n  "name": "glomeruli",')
    assert text.endswith("}\n")

    # Written again, only `updated` can differ: `created` is the file's.
    first = json.loads(text)
    again = json.loads(write_tour(scrambled, file).read_text())
    assert again["created"] == first["created"]
    assert {k: v for k, v in again.items() if k != "updated"} == {
        k: v for k, v in first.items() if k != "updated"
    }


def test_a_file_that_is_not_a_tour_is_refused(tmp_path):
    (tmp_path / "notes.json").write_text('{"stops": []}')
    with pytest.raises(ValueError, match=r"notes\.json.*Not a Celldega tour"):
        read_tour(tmp_path / "notes.json")
    (tmp_path / "broken.json").write_text("{not json")
    with pytest.raises(ValueError, match="not JSON"):
        read_tour(tmp_path / "broken.json")
    with pytest.raises(ValueError, match="version 2"):
        validate_tour({"celldega_tour": 2, "stops": []})
    with pytest.raises(ValueError, match="Stop 2 has no saved view"):
        validate_tour({"celldega_tour": 1, "stops": [_stop(), {"caption": "x"}]})
    validate_tour({"celldega_tour": 1, "stops": [{"state": {}}]})  # captions may be empty


# --- a tour is of one Landscape's data ---------------------------------------------


def test_a_tour_of_other_data_is_refused(tmp_path):
    write_tour(_tour(base_url="https://example.com/other"), tmp_path / "glomeruli.json")
    with pytest.raises(ValueError, match="'glomeruli' tour is of other data"):
        _landscape(tour="glomeruli", tour_dir=tmp_path)
    # While making it, too: its stops are views of the other data.
    with pytest.raises(ValueError, match="other data"):
        _landscape(tour="glomeruli", tour_dir=tmp_path, tour_edit=True)

    landscape = _landscape()
    with pytest.raises(ValueError, match="other data"):
        landscape.tour = _tour(base_url="https://example.com/other")
    assert landscape.tour == {}


def test_a_tour_of_the_same_data_under_another_option_is_refused():
    tour = _tour()
    tour["source"]["options"]["segmentation"] = "cellpose"
    with pytest.raises(ValueError, match="segmentation 'cellpose', not 'default'"):
        _landscape(tour=tour)


def test_local_data_is_the_same_on_another_port():
    """A local server's port changes from one session to the next."""
    assert data_url("http://localhost:8765/kidney/") == data_url("http://127.0.0.1:9001/kidney")
    assert data_url("https://example.com:8443/kidney") != data_url("https://example.com/kidney")
    tour = _tour(base_url="http://localhost:8765/kidney")
    assert _landscape(base_url="http://127.0.0.1:9001/kidney", tour=tour).tour["name"] == (
        "glomeruli"
    )
    with pytest.raises(ValueError, match="other data"):
        _landscape(base_url="http://127.0.0.1:9001/brain", tour=tour)


def test_a_tour_of_several_datasets_names_them_in_order():
    """A stop names its dataset by position: the datasets must be the same ones."""
    urls = ["https://example.com/a", "https://example.com/b"]
    tour = _tour()
    tour["source"] = {"options": {"base_urls": [{"url": url} for url in urls]}, "base_url": urls[1]}
    assert _landscape(base_url=urls, tour=tour).tour["name"] == "glomeruli"
    with pytest.raises(ValueError, match="its datasets"):
        _landscape(base_url=urls[::-1], tour=tour)
    with pytest.raises(ValueError, match="its datasets"):
        _landscape(base_url=urls[0], tour=tour)


def test_a_tour_that_records_no_source_is_not_compared():
    """The browser still compares the data itself before it plays."""
    tour = {"celldega_tour": TOUR_VERSION, "name": "by hand", "stops": [_stop()]}
    assert _landscape(tour=tour).tour["name"] == "by hand"
