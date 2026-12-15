"""Bounded Clerk workflow, independent of widgets, transports and model providers.

``run_turn`` is a generator of plain-data events. Hosts resolve ``apply``,
``observe``, ``follow_up`` and ``correct`` requests using ``send(result)``. Other
events are notifications and resume with ``send(None)``. This works with notebook
comms, an application's browser bridge, or a headless test adapter. No model or
browser side effect happens inside the engine.
"""

from __future__ import annotations

from copy import deepcopy
import json

from .analysis import extract_notebook
from .llm import extract_actions, extract_findings, extract_views


PROTOCOL_VERSION = 2  # 2 adds the ``correct`` request after a refused action
#: The ``reads`` (lookup results) a host's ``apply`` result may hold: any of them
#: sends the results back to the model for another round.
LOOKUPS = ("genes", "markers", "enrichr", "pubmed", "regions")


def run_turn(
    answer: str | None = None,
    *,
    max_rounds: int = 6,
    pending_actions: dict | None = None,
    max_corrections: int = 1,
):
    """Interpret a reply, perform bounded evidence rounds, or emit resumable pause.

    ``apply`` returns ``{changes: [...], reads: {...}}`` only after completion, or
    ``{error: message}`` (with ``applied: [...]`` for any part that did change).
    ``observe`` receives that result and returns host evidence; ``follow_up``
    receives that evidence and returns the next model reply string. A pause carries
    actions which can start a new invocation via ``pending_actions``.

    After an ``apply`` the host refused with an error, the engine reports it
    (``error``) and then asks the host to tell the model (``correct``, with the
    ``actions``, the ``error`` and what was ``applied``), so the model can send a
    corrected request or answer without one: the host returns the model's next
    reply, or ``None`` to end the turn. At most ``max_corrections`` times a turn.
    """
    if isinstance(max_rounds, bool) or not isinstance(max_rounds, int) or max_rounds < 0:
        raise ValueError("max_rounds must be a nonnegative integer")
    if (
        isinstance(max_corrections, bool)
        or not isinstance(max_corrections, int)
        or max_corrections < 0
    ):
        raise ValueError("max_corrections must be a nonnegative integer")
    rounds, previous, corrections = 0, None, 0
    while True:
        said = False
        if pending_actions is not None:
            actions, problem, pending_actions = pending_actions, None, None
        else:
            text, actions, problem = extract_actions(answer or "")
            text, findings, findings_problem = extract_findings(text)
            text, views, views_problem = extract_views(text)
            text, notebook, notebook_problem = extract_notebook(text)
            said = bool(text)
            if text:
                yield {"kind": "answer", "text": text, "views": views or {}}
            if findings:
                yield {"kind": "findings", "findings": findings}
            if notebook:
                # A drafted analysis notebook: written for the scientist, never run here.
                yield {"kind": "notebook", "notebook": notebook}
            for issue in (problem, findings_problem, views_problem, notebook_problem):
                if issue:
                    yield {"kind": "error", "text": issue}
        if problem or not actions:
            return
        actions = deepcopy(actions)
        keep_going = bool(actions.pop("continue", False))
        signature = json.dumps(actions, sort_keys=True, default=str)
        if signature == previous:
            # The same request again: nothing new to do. Say so when the reply
            # held nothing else, or the turn would end without a word.
            if not said:
                yield {
                    "kind": "error",
                    "text": "Clerk asked for the same lookups or view changes again, "
                    "so it stopped. Ask again, or rephrase the question.",
                }
            return
        if rounds >= max_rounds:
            yield {
                "kind": "pause",
                "rounds": rounds,
                "actions": {**actions, "continue": keep_going},
            }
            return
        previous = signature
        rounds += 1
        result = yield {"kind": "apply", "actions": actions}
        if (
            not isinstance(result, dict)
            or result.get("error")
            or not isinstance(result.get("changes"), list)
            or not isinstance(result.get("reads"), dict)
        ):
            error = result.get("error") if isinstance(result, dict) else None
            yield {
                "kind": "error",
                "text": "Couldn't do that: " + str(error or "missing action completion"),
            }
            # A request the host refused (a name it doesn't have, a setting that
            # doesn't apply here) is the model's to correct, once: without this it
            # never learns that nothing changed. A completion that went missing is
            # the host's problem, and ends the turn.
            if not error or corrections >= max_corrections:
                return
            corrections += 1
            answer = yield {
                "kind": "correct",
                "actions": actions,
                "error": str(error),
                "applied": [str(change) for change in result.get("applied") or []],
            }
            if not isinstance(answer, str) or not answer.strip():
                return
            continue
        reads = result.get("reads") or {}
        has_reads = any(reads.get(key) for key in LOOKUPS)
        evidence = yield {
            "kind": "observe",
            "actions": actions,
            "changes": result.get("changes") or [],
            "reads": reads,
            "continue": has_reads or keep_going,
        }
        if not (has_reads or keep_going):
            return
        answer = yield {"kind": "follow_up", "evidence": evidence}
