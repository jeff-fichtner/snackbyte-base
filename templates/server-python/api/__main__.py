"""Starts the server: ``python -m api``."""

import os

import uvicorn

from api.app import create_app
from api.config import read_port

port = read_port(os.environ)
uvicorn.run(
    create_app(),
    host="0.0.0.0",  # noqa: S104 - a container is reached from outside itself
    port=port,
)
