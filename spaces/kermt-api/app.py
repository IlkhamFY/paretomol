"""Hugging Face Space: numeric ADMET scores from a fine-tuned KERMT checkpoint.

Inference calls ``task.predict.make_predictions`` in NVIDIA-BioNeMo/KERMT
v2.1.0, the same function ``python main.py predict`` uses. The model is
loaded from ``CHECKPOINT_PATH`` (or ``/data/kermt-admet/model.pt``). A
missing file, or a file whose state dict has no task FFN, returns an error
and does not score SMILES.
"""

from __future__ import annotations

import os
import threading
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from response import (
    NO_CHECKPOINT_ERROR,
    BACKBONE,
    no_heads_error,
    prediction_payload,
    state_dict_has_task_heads,
)

app = FastAPI(title="KERMT ADMET", version="oral-profile")
_lock = threading.Lock()
_inspected: dict | None = None


class PredictRequest(BaseModel):
    smiles: list[str] = Field(min_length=1)
    names: list[str] | None = None


def checkpoint_path() -> Path | None:
    configured = os.environ.get("CHECKPOINT_PATH", "").strip()
    if configured:
        path = Path(configured)
        return path if path.is_file() else None
    for candidate in (Path("/data/kermt-admet/model.pt"), Path("/checkpoint/model.pt")):
        if candidate.is_file():
            return candidate
    return None


def inspect_checkpoint() -> dict:
    """Load the checkpoint far enough to see whether task heads exist."""
    global _inspected
    path = checkpoint_path()
    if path is None:
        return {"ok": False, "task_heads": False, "error": NO_CHECKPOINT_ERROR, "path": None}
    if _inspected and _inspected.get("path") == str(path):
        return _inspected
    import torch
    state = torch.load(path, map_location="cpu", weights_only=False)
    keys = list((state.get("state_dict") or {}).keys())
    args = state.get("args")
    tasks = list(getattr(args, "task_names", None) or [])
    has_heads = state_dict_has_task_heads(keys)
    _inspected = {
        "ok": has_heads,
        "task_heads": has_heads,
        "error": None if has_heads else no_heads_error(str(path)),
        "path": str(path),
        "tasks": tasks,
        "backbone": BACKBONE,
    }
    return _inspected


@app.get("/health")
def health():
    info = inspect_checkpoint()
    if not info["task_heads"]:
        return JSONResponse(
            {
                "status": "error",
                "task_heads": False,
                "backbone": BACKBONE,
                "error": info["error"],
            },
            status_code=503,
        )
    return {
        "status": "ok",
        "task_heads": True,
        "backbone": BACKBONE,
        "endpoints": info["tasks"],
        "checkpoint": info["path"],
    }


@app.post("/predict")
def predict(body: PredictRequest):
    if body.names is not None and len(body.names) != len(body.smiles):
        return JSONResponse(
            {"error": "names and smiles must be the same length"},
            status_code=400,
        )
    info = inspect_checkpoint()
    if not info["task_heads"]:
        return JSONResponse(
            {"task_heads": False, "error": info["error"]},
            status_code=503,
        )
    try:
        scored_smiles, tasks, aligned = _run_kermt(info["path"], body.smiles)
    except Exception as exc:  # noqa: BLE001 — surface the KERMT error, do not invent scores
        return JSONResponse(
            {"task_heads": True, "error": f"{type(exc).__name__}: {exc}"},
            status_code=500,
        )
    if len(scored_smiles) != len(body.smiles):
        return JSONResponse(
            {"task_heads": True, "error": "KERMT returned a different number of rows than SMILES sent."},
            status_code=500,
        )
    payload = prediction_payload(scored_smiles, body.names, tasks, aligned)
    if not payload["properties"]:
        return JSONResponse(
            {
                "task_heads": True,
                "error": "KERMT returned no finite endpoint scores for these SMILES.",
                "results": payload["results"],
            },
            status_code=422,
        )
    payload["version"] = "kermt-oral-profile"
    return payload


def _run_kermt(checkpoint: str, smiles: list[str]):
    """Call ``task.predict.make_predictions`` the way ``main.py predict`` does.

    ``make_predictions(smiles=...)`` builds the dataset with
    ``get_data_from_smiles`` and does not pass ``args``, so
    ``--features_generator`` never runs and ``features_size`` stays 0. A
    checkpoint trained with ``rdkit_2d_normalized_cuik_molmaker`` then raises
    a feature-size mismatch. The CSV path (``--data_path``) is the one
    ``python main.py predict`` uses, and ``get_data`` applies the generator.
    """
    import csv
    import sys
    import tempfile
    from argparse import Namespace
    import numpy as np

    repo = os.environ.get("KERMT_REPO", "/opt/KERMT")
    if repo not in sys.path:
        sys.path.insert(0, repo)
    # CPU path, checked against KERMT v2.1.0 (commit 5134ace):
    # make_predictions calls torch.cuda.set_device only when args.gpu is not
    # None (task/predict.py). load_checkpoint_for_prediction torch.loads with
    # map_location=cpu and calls model.cuda() only when cuda=True
    # (kermt/util/utils.py). GTransEncoder.forward and
    # KermtFinetuneTask.forward_branches move tensors with .cuda() only when
    # args.cuda is true. There is no --device flag. --no_cuda exists, but the
    # predict parser cannot start on a CPU-only machine: --gpu defaults to 0
    # and its choices are range(torch.cuda.device_count()), which is empty.
    # This process does not use that parser.
    from kermt.util.utils import load_args
    from task.predict import make_predictions

    train_args = load_args(checkpoint)
    args = Namespace(**vars(train_args))
    generator = getattr(args, "features_generator", None)
    if isinstance(generator, str):
        args.features_generator = [generator]
    args.checkpoint_paths = [checkpoint]
    args.checkpoint_path = checkpoint
    args.cuda = False
    args.gpu = None
    args.batch_size = int(os.environ.get("KERMT_BATCH_SIZE", "8"))
    args.use_compound_names = False

    fd, csv_path = tempfile.mkstemp(suffix=".csv")
    os.close(fd)
    try:
        with open(csv_path, "w", newline="") as handle:
            writer = csv.writer(handle)
            writer.writerow(["smiles"])
            for smile in smiles:
                writer.writerow([smile])
        args.data_path = csv_path
        with _lock:
            avg_preds, test_smiles = make_predictions(args)
    finally:
        os.unlink(csv_path)
    tasks = list(args.task_names)
    aligned: list[list[float] | None] = [None] * len(test_smiles)
    valid = list(getattr(args, "valid_indices", []) or [])
    for row_index, source_index in enumerate(valid):
        aligned[source_index] = np.asarray(avg_preds[row_index], dtype=float).tolist()
    return list(test_smiles), tasks, aligned
