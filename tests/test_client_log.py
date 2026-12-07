import json

import pytest

app_module = pytest.importorskip("app")
from fastapi.testclient import TestClient  # noqa: E402


def test_client_log_appends_one_line(tmp_path, monkeypatch):
    out = tmp_path / "projects"
    out.mkdir()
    monkeypatch.setattr(app_module, "OUTPUT_DIR", str(out))
    monkeypatch.setattr(app_module, "BILLING_ENABLED", False)
    client = TestClient(app_module.app)
    r = client.post("/api/client-log", json={"kind": "black", "events": [{"kind": "play"}]})
    assert r.status_code == 200
    lines = (tmp_path / "client_incidents.log").read_text(encoding="utf-8").splitlines()
    assert len(lines) == 1 and json.loads(lines[0])["kind"] == "black"


def test_client_log_rejects_bad_input_and_cloud(tmp_path, monkeypatch):
    monkeypatch.setattr(app_module, "OUTPUT_DIR", str(tmp_path / "projects"))
    monkeypatch.setattr(app_module, "BILLING_ENABLED", False)
    client = TestClient(app_module.app)
    assert client.post("/api/client-log", content=b"[1]").status_code == 400
    assert client.post("/api/client-log", content=b"x" * 70000).status_code == 413
    monkeypatch.setattr(app_module, "BILLING_ENABLED", True)
    assert client.post("/api/client-log", json={}).status_code == 404
