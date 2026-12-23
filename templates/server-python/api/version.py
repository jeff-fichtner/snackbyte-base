"""The body of ``/api/version``: the running build, for confirming what is deployed."""

from collections.abc import Mapping
from typing import TypedDict

from api.config import required
from api.environment import LOCAL, Environment


class Version(TypedDict):
    number: str
    commit: str
    buildDate: str
    environment: str


def read_version(environment: Environment, variables: Mapping[str, str]) -> Version:
    """The version a server built for ``environment`` reports.

    A server built for a deployed environment requires the number, commit and date its deploy sets,
    so one that could not say what it is never starts. A local one has no deploy to name and reports
    placeholders. The environment is the baked identity, not a runtime variable.
    """
    if environment == LOCAL:
        return {
            "number": "0.0.0-dev",
            "commit": "dev",
            "buildDate": "dev",
            "environment": environment.name,
        }
    return {
        "number": required(variables, "APP_VERSION"),
        "commit": required(variables, "BUILD_GIT_COMMIT"),
        "buildDate": required(variables, "BUILD_DATE"),
        "environment": environment.name,
    }
