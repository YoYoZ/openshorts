"""Persistence and deletion behavior for the local projects sidebar."""
import asyncio
import json
import uuid

import pytest

app_module = pytest.importorskip("app")


@pytest.fixture
def project_disk(tmp_path, monkeypatch):
    out = tmp_path / "projects"
    uploads = tmp_path / "uploads"
    out.mkdir()
    uploads.mkdir()
    monkeypatch.setattr(app_module, "OUTPUT_DIR", str(out))
    monkeypatch.setattr(app_module, "UPLOAD_DIR", str(uploads))
    monkeypatch.setattr(app_module, "jobs", {})
    monkeypatch.setattr(app_module, "_meta_summary_cache", {})
    return out


def _id():
    return str(uuid.uuid4())


def test_projects_lists_older_than_one_hundred(project_disk):
    ids = []
    for _ in range(101):
        job_id = _id()
        ids.append(job_id)
        d = project_disk / job_id
        d.mkdir()
        (d / "Title_metadata.json").write_text('{"shorts": []}', encoding="utf-8")
    result = asyncio.run(app_module.local_projects())
    assert len(result) == 101
    assert set(ids) == {p["job_id"] for p in result}


def test_projects_skips_empty_directories(project_disk):
    (project_disk / _id()).mkdir()
    assert asyncio.run(app_module.local_projects()) == []


def test_failed_delete_tombstones_project(project_disk, monkeypatch):
    job_id = _id()
    d = project_disk / job_id
    d.mkdir()
    (d / "Title_metadata.json").write_text('{"shorts": []}', encoding="utf-8")
    monkeypatch.setattr(app_module, "_retry_remove_tree", lambda _path: False)

    res = asyncio.run(app_module.delete_local_project(job_id))
    assert res == {"deleted": True, "pending": True}
    assert job_id not in {p["job_id"] for p in asyncio.run(app_module.local_projects())}
    tombstones = json.loads((project_disk / app_module._DELETED_PROJECTS_FILE).read_text())
    assert job_id in tombstones


def test_recovery_reads_bom_metadata_and_keeps_completed_job(project_disk, monkeypatch):
    job_id = _id()
    d = project_disk / job_id
    d.mkdir()
    (d / "Title_metadata.json").write_text('\ufeff{"shorts": [{"start": 0, "end": 1}]}', encoding="utf-8")
    jobs = {}
    monkeypatch.setattr(app_module, "jobs", jobs)
    app_module._recover_jobs_from_disk()
    assert jobs[job_id]["status"] == "completed"
    assert len(jobs[job_id]["result"]["clips"]) == 1

