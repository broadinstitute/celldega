# Hosting the bounded Clerk workflow

`celldega.clerk.run_turn` implements the bounded interpretation/evidence loop without
widget traits, a browser transport or a model client. It consumes an initial model
reply and yields plain-data events. The notebook's `Clerk._work` is one adapter;
Celldega-App 0.8.0 is another, running the loop in a Python process beside its
renderer (see [celldega-app integration points](#celldega-app-integration-points)).

The POC scope is: explain the current view, inspect evidence, show a cited view, return
to the user's saved view, export and reopen. Reports, the saved-view schema and the
workflow can be reused separately. Batch annotation, Make-tier execution and video
remain outside this acceptance path.

## Engine protocol v2

`celldega.clerk.engine.PROTOCOL_VERSION` identifies the event protocol. Start with
`run_turn(answer, max_rounds=6)`. Resume a `pause` using its `actions` as
`pending_actions` in a new invocation. The engine does not run a request identical
to the previous one (it reports the repeat when the reply said nothing else), and it
stops on a missing completion before gathering further evidence.

Version 2 adds the `correct` request. When the host refuses an `apply` (it returns
`{error: ...}`), the model would otherwise never learn that nothing changed. The
engine reports the error, then asks the host to tell the model what went wrong and
what did change, once per turn (`max_corrections=1`; `0` turns it off). The model's
next reply is interpreted like any other: a corrected request, or an answer that says
what could not be done. A second refusal ends the turn.

| Event `kind` | Host responsibility | Value sent back to the generator |
| --- | --- | --- |
| `answer` | Display/store `text` and cited `views` | `None` |
| `findings` | Store proposals separately from accepted scientist annotations | `None` |
| `notebook` | Offer or write the drafted analysis notebook; never run it | `None` |
| `error` | Display/store `text` | `None` |
| `pause` | Store `actions`; offer explicit continuation with a fresh budget | `None` |
| `apply` | Validate the whole of `actions` before changing anything, execute supported API operations, await completion | `{changes: [...], reads: {...}}`, or `{error: "...", applied: [...]}` with any changes that were made |
| `correct` | Tell the model that `actions` were refused: the `error` and what was `applied` | Next reply string, or `None` to end the turn |
| `observe` | Capture coordinated Snapshots, run requested reads, preserve evidence | A host-defined plain-data evidence envelope |
| `follow_up` | Send that evidence to the chosen model backend | Next reply string |

An asynchronous application adapter can drive the synchronous generator without
blocking its transport:

```python
from celldega.clerk import run_turn

workflow = run_turn(initial_reply)
response = None
while True:
    try:
        event = workflow.send(response)
    except StopIteration:
        break
    response = None
    if event["kind"] in {"apply", "correct", "observe", "follow_up"}:
        response = await host.resolve(event)
    else:
        await host.publish(event)
```

`host` is supplied by the embedding application. It owns model/session lifetime,
validation of allowed operations, widget addressing, cancellation, lookups, UI and
durable storage. The engine owns interpretation of action/view blocks, round budgets,
duplicate suppression, the one correction after a refusal, and the decision to
continue. This keeps provider-specific sessions out of the visualization API.

A host that checks requests the way the notebook's Clerk does can reuse its pieces:
`Landscape.apply_state(changes, dry_run=True)` and
`Clustergram.apply_state(changes, dry_run=True)` validate without changing anything,
`celldega.clerk.settings` holds the settings Clerk is offered (`ACTION_KEYS`,
`VIEW_KEYS`, and `describe(widget, available)` for the prompt), and
`build_follow_up(correction=...)` writes the message for a `correct` request.

## celldega-app integration points

[Celldega-App](../../getting-started/desktop-app.md#ask-clerk) hosts this workflow
from version 0.8.0, which pins Celldega 0.30.0 for both JavaScript and Python. Its
**Ask Clerk** keeps the three parts of Clerk in three places:

- **The panel** is Celldega's own, drawn by `celldega.render_clerk` on a model that the
  renderer provides. Evidence links in a conversation are followed in the renderer.
- **The workflow** (`run_turn`, with its prompts, lookups and checks) runs in a Python
  host process, one per window, speaking JSON lines. Model calls go through the `claude`
  command-line tool.
- **The views** stay in the window. When the host needs one (a screenshot and state to
  send, or a change Clerk asked for), it sends a request that the renderer carries out
  with the view's `snapshot` or `apply_state`.

A host's events go only to the window that owns it. They carry screenshots, so they
never pass through `obs_app`, the app's channel between windows. The app's README
describes the arrangement under
[Clerk asked live](https://github.com/broadinstitute/celldega-app/blob/v0.8.0/README.md#clerk-asked-live).

The app has an Electron main-process `obs_app`, scoped window IDs, renderer-held
visualization instances and Python processes that speak JSON lines. The points below
are the guidance its integration was planned from. They apply to any application
that hosts the workflow with those boundaries rather than embedding notebook widgets:

1. Pin the JS dependency and the managed Python lock together to one release
   containing these APIs.
2. Keep each live visualization in the renderer's registry, addressed by `window_id`.
   Main routes requests carrying `request_id`, `window_id` and `scope_id`; validate the
   current scope for every request because a window can change datasets.
3. Dispatch only supported operations to `get_state`, `apply_state`, `snapshot` and
   `restore_snapshot`. Return completion/errors with the same request ID. Save/export
   remains a JS feature and should not require installing the Python runtime.
4. For Clerk, keep the workflow in a Python process (the app runs one host per
   window). Route its `apply` and `observe` requests to the renderer through main;
   route `follow_up` to the selected model backend. Keep images out of the globally
   broadcast `obs_app` channels.
5. Bind a proposed action to the evidence's data identity. For example, use
   `restore_snapshot({...evidenceSnapshot, state: proposedChanges})` to validate the
   dataset before applying the proposed settings. Capture the resulting view again;
   do not save the old evidence image as if it showed the new settings.
6. Persist saved-view envelopes and evidence records, not live widget/model objects.
   Reopening first loads the dataset, constructs fresh visualizations and invokes
   `restore_snapshot`. A scope ID routes linked windows; the content fingerprint
   validates their data. These are distinct responsibilities.

The standalone JS example exercises the renderer boundary without Electron. Engine
unit tests exercise a host without widgets or model credentials. An app integration
should additionally test window closure, cancellation, dataset switching during an
action, and responses arriving after a view is replaced.
