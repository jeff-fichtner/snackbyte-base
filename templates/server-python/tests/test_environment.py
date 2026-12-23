"""The environment a build is made for, and how the build bakes it into the server."""

import json
import subprocess
import sys
from pathlib import Path

import pytest

from api.baked import ENVIRONMENT
from api.environment import LOCAL, Environment
from build import build, find_manifest, resolve_environment
from tests.support import PRODUCTION, STAGING

SERVER = Path(__file__).resolve().parent.parent
MANIFEST = {
    "environments": [
        {"name": "production", "branch": "main", "isPublicFace": True, "noindex": False},
        {"name": "staging", "branch": "dev", "isPublicFace": False, "noindex": True},
    ]
}


@pytest.fixture
def server(tmp_path: Path) -> Path:
    """A server/ folder holding a stand-in api package, in an app that holds the manifest."""
    folder = tmp_path / "server"
    (folder / "api").mkdir(parents=True)
    for module in ("__init__.py", "environment.py", "baked.py"):
        (folder / "api" / module).write_text((SERVER / "api" / module).read_text())
    (tmp_path / "environments.json").write_text(json.dumps(MANIFEST))
    return folder


def baked_in(out: Path) -> str:
    """The environment the built server in ``out`` reports, read by a Python started there."""
    return subprocess.run(
        [sys.executable, "-c", "from api.baked import ENVIRONMENT; print(ENVIRONMENT)"],
        cwd=out,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()


def test_the_source_is_the_local_identity() -> None:
    assert ENVIRONMENT == LOCAL


def test_is_compares_the_name() -> None:
    assert STAGING.is_("staging")
    assert not STAGING.is_("production")


@pytest.mark.parametrize("name", [None, ""])
def test_a_build_for_no_environment_is_local(server: Path, name: str | None) -> None:
    assert build(server, name) == LOCAL
    assert baked_in(server / "out") == repr(LOCAL)


@pytest.mark.parametrize("environment", [STAGING, PRODUCTION])
def test_a_build_bakes_the_entry_it_is_made_for(server: Path, environment: Environment) -> None:
    built = build(server, environment.name)

    assert built == environment
    assert baked_in(server / "out") == repr(environment)


def test_a_build_replaces_the_one_before_it(server: Path) -> None:
    (server / "out" / "wwwroot").mkdir(parents=True)

    build(server, "staging")

    assert [path.name for path in (server / "out").iterdir()] == ["api"]


def test_an_unlisted_environment_stops_the_build_naming_the_known_ones(server: Path) -> None:
    manifest = find_manifest(server)

    with pytest.raises(SystemExit) as stopped:
        resolve_environment("qa", manifest)

    assert str(stopped.value) == (
        f"APP_ENV_NAME='qa' is not an environment in {manifest} (have: production, staging)."
    )


@pytest.mark.parametrize("facet", ["isPublicFace", "noindex"])
@pytest.mark.parametrize("value", ["false", None])
def test_a_facet_that_is_not_true_or_false_stops_the_build_naming_it(
    server: Path, facet: str, value: str | None
) -> None:
    entry = {"name": "production", "isPublicFace": True, "noindex": False, facet: value}
    manifest = server.parent / "environments.json"
    manifest.write_text(json.dumps({"environments": [entry]}))

    with pytest.raises(SystemExit, match=f"^{facet} of 'production' in .* must be true or false"):
        build(server, "production")


def test_the_projects_own_manifest_comes_before_the_folder_above(server: Path) -> None:
    assert find_manifest(server) == server.parent / "environments.json"
    (server / "environments.json").write_text(json.dumps(MANIFEST))
    assert find_manifest(server) == server / "environments.json"


def test_no_manifest_stops_the_build_naming_both_places(server: Path) -> None:
    (server.parent / "environments.json").unlink()

    with pytest.raises(SystemExit) as stopped:
        build(server, None)

    assert str(server / "environments.json") in str(stopped.value)
    assert str(server.parent / "environments.json") in str(stopped.value)
