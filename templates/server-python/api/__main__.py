"""Starts the server: ``python -m api``, with ``--reload`` to restart it when its code changes."""

import argparse
import os
from pathlib import Path

import uvicorn

from api.config import read_port

parser = argparse.ArgumentParser(prog="python -m api")
parser.add_argument("--reload", action="store_true", help="restart when the code changes")
arguments = parser.parse_args()

uvicorn.run(
    "api.app:create_app",
    factory=True,
    host="0.0.0.0",  # noqa: S104 - a container is reached from outside itself
    port=read_port(os.environ),
    reload=arguments.reload,
    reload_dirs=[str(Path(__file__).parent)],
)
