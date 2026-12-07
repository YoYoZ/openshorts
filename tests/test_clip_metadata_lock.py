import asyncio
import json
import threading

import pytest

app_module = pytest.importorskip("app")


def test_update_clip_serializes_concurrent_mutations(tmp_path, monkeypatch):
    job_id = "metadata-lock-test"
    job_dir = tmp_path / job_id
    job_dir.mkdir()
    path = job_dir / "project_metadata.json"
    path.write_text(json.dumps({"shorts": [{"count": 0}]}))
    monkeypatch.setattr(app_module, "OUTPUT_DIR", str(tmp_path))

    def increment():
        for _ in range(80):
            app_module.update_clip(job_id, 0,
                                  lambda clip, _data: clip.update(count=clip["count"] + 1))

    workers = [threading.Thread(target=increment) for _ in range(6)]
    for worker in workers:
        worker.start()
    for worker in workers:
        worker.join()

    assert json.loads(path.read_text())["shorts"][0]["count"] == 480


def test_done_rejects_negative_clip_index(tmp_path, monkeypatch):
    job_id = "00000000-0000-4000-8000-000000000001"
    job_dir = tmp_path / job_id
    job_dir.mkdir()
    (job_dir / "project_metadata.json").write_text(json.dumps({"shorts": [{"done": False}]}))
    monkeypatch.setattr(app_module, "OUTPUT_DIR", str(tmp_path))

    with pytest.raises(app_module.HTTPException) as exc:
        asyncio.run(app_module.set_clip_done(job_id, -1, app_module.ClipDoneRequest()))
    assert exc.value.status_code == 404
