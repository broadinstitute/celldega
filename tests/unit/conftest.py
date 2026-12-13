"""Shared fixtures for the unit tests."""

import subprocess

import pytest


@pytest.fixture(autouse=True)
def _no_model_calls(monkeypatch):
    """Keep unit tests away from the real model.

    Clerk answers by running the ``claude`` CLI. A test that needs a reply fakes
    one (``clerk.ask``, or ``subprocess.run`` for tests of the CLI call itself);
    one that forgets fails here instead of making a real, billed call.
    """
    from celldega.clerk import llm

    real_run = subprocess.run
    run_claude = llm.run_claude

    def guarded(*args, **kwargs):
        if llm.subprocess.run is real_run:
            raise AssertionError(
                "a unit test reached the claude CLI: fake clerk.ask (or subprocess.run)"
            )
        return run_claude(*args, **kwargs)

    monkeypatch.setattr(llm, "run_claude", guarded)
