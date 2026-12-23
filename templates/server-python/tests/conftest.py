from pathlib import Path

import pytest


@pytest.fixture
def no_web_root(tmp_path: Path) -> Path:
    return tmp_path / "wwwroot"


@pytest.fixture
def web_root(tmp_path: Path) -> Path:
    """A small stand-in web build."""
    root = tmp_path / "wwwroot"
    (root / "assets").mkdir(parents=True)
    (root / "index.html").write_text('<!doctype html><div id="root"></div>')
    (root / "assets" / "app.js").write_text("console.log('app');")
    (tmp_path / "outside.txt").write_text("not served")
    return root
