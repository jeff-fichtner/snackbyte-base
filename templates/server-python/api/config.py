"""The server's configuration, read from environment variables when it starts."""

import json
from collections.abc import Mapping

DEFAULT_PORT = 8080


class ConfigurationError(Exception):
    """A variable is missing or unusable. The message names it, and the server does not start."""


def required(variables: Mapping[str, str], name: str) -> str:
    """The value of a variable the server cannot run without.

    There is no default to pass: a missing or blank value stops startup, naming the variable.
    """
    value = variables.get(name, "").strip()
    if not value:
        raise ConfigurationError(f"{name} is required and is not set.")
    return value


def read_port(variables: Mapping[str, str]) -> int:
    """The port to listen on, from PORT.

    Unset, it is 8080. That default cannot cause wrong behaviour: in production it never applies,
    because the platform injects PORT and the image also sets PORT=8080, and a server listening
    anywhere but the injected port fails the platform's startup probe, so the deploy fails instead
    of serving. Locally 8080 is the value the app's .env and the web dev proxy use.

    Set, it must be a whole number from 1 to 65535. A blank value is the case this guards: read as
    0, it would bind a random port while the dev proxy pointed at another.
    """
    raw = variables.get("PORT")
    if raw is None:
        return DEFAULT_PORT
    text = raw.strip()
    if text.isascii() and text.isdigit() and len(text) <= 5 and 1 <= int(text) <= 65535:
        return int(text)
    raise ConfigurationError(f"PORT must be a whole number from 1 to 65535, got {json.dumps(raw)}.")
