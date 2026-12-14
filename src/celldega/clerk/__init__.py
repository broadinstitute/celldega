"""Clerk -- Celldega's AI tool for exploring and interpreting its visualizations.

.. warning:: Experimental. Clerk is a proof of concept: its features, API and saved
   formats may change between releases, without deprecation.

Not an MCP server: the prompts, actions and lookups that let Claude read and drive
linked Celldega widgets and consult outside tools (Enrichr, PubMed).

This is the *backend* module (analysis, prompt building, data structures). The paired
visualization lives at :class:`celldega.viz.Clerk`. Keeping the two separate mirrors the
rest of the library: ``dega.clerk`` does the reasoning/data work, ``dega.viz.Clerk``
renders it.

Clerk talks to Claude via the local ``claude`` CLI (kernel-side, no API key). It reasons
from evidence that Celldega gathers -- the linked views' state, a Landscape screenshot,
lookups it asks for, and free-text context. A conversation continues in one CLI session:
follow-up rounds and later questions resume it and send only what changed, so the
conversation so far is read from the API's cache.

The view settings Clerk may use are one table, :mod:`celldega.clerk.settings`: its
prompts list them from it and its requests are checked against it. A turn is run by
:func:`run_turn` (:mod:`celldega.clerk.engine`), which is independent of widgets and
of the model: a request the host refuses is reported back to the model once, so it
can correct it.

Clerk can also find where cells gather in the tissue (a ``regions`` lookup, run in
the kernel with :func:`celldega.nbhd.find_regions` on cells chosen by a
``celldega.select`` query; only region summaries reach the model), and read
Snapshots the scientist sends with a question (``Clerk.attach`` or SNAP's SEND TO
CLERK): each image, its note and the view's state (see :func:`format_attachments`).

Example::

    import celldega as dega

    answer = dega.clerk.ask(
        "What cell type is this?",
        gene_list=["CD3D", "CD8A", "CD2"],
        info="Cluster 5, Xenium lung",
    )
"""

from . import lookups
from .engine import run_turn
from .llm import (
    CLUSTERGRAM_ACTIONS_HELP,
    DEFAULT_TIMEOUT,
    EFFORT_LEVELS,
    LOGIN_HELP,
    ClerkBackendError,
    Session,
    ask,
    build_follow_up,
    build_next_question,
    build_prompt,
    claude_auth_status,
    claude_available,
    describe_anndata,
    extract_actions,
    extract_findings,
    extract_views,
    follow_up,
    format_clustergram_state,
    format_dataset_portraits,
    format_enrich_state,
    format_landscape_state,
    format_yearbook_state,
    next_question,
    resolve_dendrogram_groups,
    run_claude,
)
from .prompts import SYSTEM_PROMPT, actions_help


__all__ = [
    "CLUSTERGRAM_ACTIONS_HELP",
    "DEFAULT_TIMEOUT",
    "EFFORT_LEVELS",
    "LOGIN_HELP",
    "SYSTEM_PROMPT",
    "ClerkBackendError",
    "Session",
    "actions_help",
    "ask",
    "build_follow_up",
    "build_next_question",
    "build_prompt",
    "claude_auth_status",
    "claude_available",
    "describe_anndata",
    "extract_actions",
    "extract_findings",
    "extract_views",
    "follow_up",
    "format_clustergram_state",
    "format_dataset_portraits",
    "format_enrich_state",
    "format_landscape_state",
    "format_yearbook_state",
    "lookups",
    "next_question",
    "resolve_dendrogram_groups",
    "run_claude",
    "run_turn",
]
