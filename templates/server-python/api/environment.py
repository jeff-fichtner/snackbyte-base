"""The environment this server was built for."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Environment:
    """One environment's identity, for server code that varies by environment.

    ``if environment.is_("staging")`` needs no feature-flag system.
    """

    name: str
    is_public_face: bool
    noindex: bool

    def is_(self, name: str) -> bool:
        """True when this is the named environment."""
        return self.name == name


LOCAL = Environment(name="local", is_public_face=False, noindex=True)
"""The identity of a server built for no environment: local development and tests."""
