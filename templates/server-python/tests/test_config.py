import re
import subprocess
import sys
from pathlib import Path

import pytest

from api.config import ConfigurationError, read_port, required

SERVER = Path(__file__).resolve().parent.parent


def test_an_unset_port_is_8080() -> None:
    assert read_port({}) == 8080


@pytest.mark.parametrize(
    ("raw", "expected"), [("1", 1), ("3000", 3000), ("65535", 65535), (" 8081 ", 8081)]
)
def test_a_whole_number_in_range_is_the_port(raw: str, expected: int) -> None:
    assert read_port({"PORT": raw}) == expected


@pytest.mark.parametrize(
    "raw", ["", "   ", "0", "65536", "-1", "80.5", "http", "8_080", "٣", "9" * 5000]
)
def test_any_other_port_is_an_error_naming_port(raw: str) -> None:
    with pytest.raises(ConfigurationError, match="^PORT must be a whole number from 1 to 65535"):
        read_port({"PORT": raw})


def test_a_required_variable_is_its_value() -> None:
    assert required({"NAME": " value "}, "NAME") == "value"


@pytest.mark.parametrize("variables", [{}, {"NAME": ""}, {"NAME": "  "}])
def test_a_missing_or_blank_required_variable_is_an_error_naming_it(
    variables: dict[str, str],
) -> None:
    with pytest.raises(ConfigurationError, match=re.escape("NAME is required and is not set.")):
        required(variables, "NAME")


def test_a_blank_port_stops_the_server_starting() -> None:
    run = subprocess.run(
        [sys.executable, "-m", "api"],
        cwd=SERVER,
        env={"PORT": ""},
        capture_output=True,
        text=True,
        timeout=30,
    )

    assert run.returncode != 0
    assert 'PORT must be a whole number from 1 to 65535, got "".' in run.stderr
