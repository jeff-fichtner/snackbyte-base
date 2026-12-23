"""Builds the server into out/, for the environment APP_ENV_NAME names.

out/ holds the api package with that environment baked in, so the server reports the environment
its image was built for and agrees with the web build, which bakes the same entry of
environments.json. The built web app is placed beside it, in out/wwwroot. With no APP_ENV_NAME the
build is the local identity. It uses only the standard library, so it needs nothing installed.
"""

import json
import os
import shutil
import sys
from pathlib import Path

from api.environment import LOCAL, Environment

HERE = Path(__file__).resolve().parent


def find_manifest(folder: Path) -> Path:
    """This project's environments.json, or the app's one copy in the folder above."""
    candidates = [folder / "environments.json", folder.parent / "environments.json"]
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    raise SystemExit(f"environments.json not found: looked in {' and '.join(map(str, candidates))}")


def resolve_environment(name: str | None, manifest: Path) -> Environment:
    """The named entry of the manifest, or the local identity when no name is given."""
    if not name:
        return LOCAL
    entries = json.loads(manifest.read_text(encoding="utf-8"))["environments"]
    for entry in entries:
        if entry["name"] == name:
            for facet in ("isPublicFace", "noindex"):
                # The text "false" would count as true.
                if not isinstance(entry.get(facet), bool):
                    raise SystemExit(f"{facet} of '{name}' in {manifest} must be true or false.")
            return Environment(name, entry["isPublicFace"], entry["noindex"])
    known = ", ".join(entry["name"] for entry in entries)
    raise SystemExit(f"APP_ENV_NAME='{name}' is not an environment in {manifest} (have: {known}).")


def build(folder: Path, name: str | None) -> Environment:
    """Writes ``folder``/out from ``folder``/api and returns the environment baked into it."""
    environment = resolve_environment(name, find_manifest(folder))
    out = folder / "out"
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(folder / "api", out / "api", ignore=shutil.ignore_patterns("__pycache__"))
    (out / "api" / "baked.py").write_text(
        '"""Written by build.py from environments.json: the environment this build is for."""\n\n'
        "from api.environment import Environment\n\n"
        f"ENVIRONMENT = {environment!r}\n",
        encoding="utf-8",
    )
    return environment


if __name__ == "__main__":
    built = build(HERE, os.environ.get("APP_ENV_NAME"))
    sys.stdout.write(f"Built the server for {built.name} in {HERE / 'out'}\n")
