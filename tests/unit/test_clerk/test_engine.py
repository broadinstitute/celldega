import json

import pytest

from celldega.clerk.engine import run_turn


def answer(actions):
    return "Checking.\n```celldega-actions\n" + json.dumps(actions) + "\n```"


def test_headless_explain_inspect_show_cycle_has_no_widget_dependency():
    workflow = run_turn(answer({"landscape": {"clusters": ["4"]}, "continue": True}))
    assert next(workflow)["kind"] == "answer"
    action = workflow.send(None)
    assert action == {"kind": "apply", "actions": {"landscape": {"clusters": ["4"]}}}
    observed = workflow.send({"changes": ["cluster 4"], "reads": {"genes": []}})
    assert observed["kind"] == "observe" and observed["continue"]
    evidence = {"observations": {"cluster": "4"}, "snapshot": "portable-snapshot"}
    assert workflow.send(evidence) == {"kind": "follow_up", "evidence": evidence}
    assert workflow.send("The view supports the claim.")["kind"] == "answer"
    with pytest.raises(StopIteration):
        workflow.send(None)


@pytest.mark.parametrize("result", [None, {}])
def test_missing_completion_never_becomes_observed_evidence(result):
    workflow = run_turn(pending_actions={"landscape": {"clusters": ["4"]}})
    assert next(workflow)["kind"] == "apply"
    assert workflow.send(result)["kind"] == "error"
    with pytest.raises(StopIteration):
        workflow.send(None)


def test_a_refused_action_is_reported_and_the_model_gets_one_correction():
    workflow = run_turn(answer({"landscape": {"genes": ["NOPE"]}, "continue": True}))
    assert next(workflow)["kind"] == "answer"
    assert workflow.send(None)["kind"] == "apply"
    refused = {"error": "unknown Landscape genes: NOPE", "applied": ["the Clustergram: DIM"]}
    error = workflow.send(refused)
    assert error == {"kind": "error", "text": "Couldn't do that: unknown Landscape genes: NOPE"}
    correct = workflow.send(None)
    assert correct == {
        "kind": "correct",
        "actions": {"landscape": {"genes": ["NOPE"]}},
        "error": "unknown Landscape genes: NOPE",
        "applied": ["the Clustergram: DIM"],
    }
    # The corrected reply is interpreted like any other, and can act again.
    assert workflow.send(answer({"landscape": {"genes": ["GENE1"]}})) == {
        "kind": "answer",
        "text": "Checking.",
        "views": {},
    }
    retry = workflow.send(None)
    assert retry == {"kind": "apply", "actions": {"landscape": {"genes": ["GENE1"]}}}
    # A second refusal in the same turn is reported, then the turn ends.
    assert workflow.send({"error": "still wrong"})["kind"] == "error"
    with pytest.raises(StopIteration):
        workflow.send(None)


@pytest.mark.parametrize("reply", [None, "", "  "])
def test_a_host_that_does_not_correct_ends_the_turn(reply):
    workflow = run_turn(pending_actions={"landscape": {"clusters": ["4"]}})
    assert next(workflow)["kind"] == "apply"
    assert workflow.send({"error": "browser timeout"})["kind"] == "error"
    assert workflow.send(None)["kind"] == "correct"
    with pytest.raises(StopIteration):
        workflow.send(reply)


def test_no_correction_round_when_turned_off():
    workflow = run_turn(pending_actions={"landscape": {"clusters": ["4"]}}, max_corrections=0)
    assert next(workflow)["kind"] == "apply"
    assert workflow.send({"error": "browser timeout"})["kind"] == "error"
    with pytest.raises(StopIteration):
        workflow.send(None)


def test_the_same_request_again_ends_the_turn_with_a_word():
    block = "```celldega-actions\n" + json.dumps({"lookup": {"genes": ["A"]}}) + "\n```"
    workflow = run_turn(block)
    assert next(workflow)["kind"] == "apply"
    assert workflow.send({"changes": [], "reads": {"genes": ["A"]}})["kind"] == "observe"
    assert workflow.send({"found": []})["kind"] == "follow_up"
    # Only the block again, no text: the scientist is told why nothing followed.
    stopped = workflow.send(block)
    assert stopped["kind"] == "error" and "same" in stopped["text"]
    with pytest.raises(StopIteration):
        workflow.send(None)


def test_the_same_request_beside_an_answer_ends_the_turn_quietly():
    actions = {"lookup": {"genes": ["A"]}}
    workflow = run_turn(answer(actions))
    assert next(workflow)["kind"] == "answer"
    assert workflow.send(None)["kind"] == "apply"
    assert workflow.send({"changes": [], "reads": {"genes": ["A"]}})["kind"] == "observe"
    assert workflow.send({"found": []})["kind"] == "follow_up"
    assert workflow.send(answer(actions))["kind"] == "answer"
    with pytest.raises(StopIteration):
        workflow.send(None)


def test_pause_is_plain_data_and_can_resume_in_another_host():
    actions = {"landscape": {"clusters": ["4"]}}
    paused = next(run_turn(pending_actions=actions, max_rounds=0))
    assert paused["kind"] == "pause"
    reopened = json.loads(json.dumps(paused))
    resumed = run_turn(pending_actions=reopened["actions"], max_rounds=1)
    assert next(resumed)["kind"] == "apply"
    assert resumed.send({"changes": ["cluster 4"], "reads": {}})["kind"] == "observe"
    with pytest.raises(StopIteration):
        resumed.send({})
