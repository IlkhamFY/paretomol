---
title: KERMT ADMET API
emoji: 🧪
colorFrom: blue
colorTo: green
sdk: docker
app_port: 7860
pinned: false
---

# KERMT ADMET Space

This is a Docker Space that serves a **fine-tuned** KERMT checkpoint. It is not deployed from this pull request. Copy this directory to a Hugging Face Space (suggested name `IlkhamFY/kermt-api`, URL `https://ilkhamfy-kermt-api.hf.space`) only after `training/kermt-admet/train.py` has written `model.pt`.

ADMET-AI stays ParetoMol's default. Paste this Space's URL into the KERMT endpoint field. That field is `kermt_endpoint`. It does not change `admetai_endpoint`.

## CPU inference

A fine-tuned KERMT checkpoint can be scored without a GPU. Checked in NVIDIA-BioNeMo/KERMT v2.1.0, commit `5134ace11f9448d2f6a9cfe57c003f042611c840`:

- `task/predict.py` `make_predictions` calls `torch.cuda.set_device` only when `args.gpu is not None`.
- `kermt/util/utils.py` `load_checkpoint_for_prediction` loads with `map_location` on CPU and calls `model.cuda()` only when its `cuda` argument is true.
- `kermt/model/layers.py` `GTransEncoder.forward` moves the graph with `.cuda()` only when `self.cuda` or the parameters are already on CUDA. `build_model` passes `args.cuda` into that encoder.
- `kermt/model/models.py` `KermtFinetuneTask.forward_branches` moves the RDKit feature tensor with `.cuda()` only when `self.iscuda` (`args.cuda`) is true.
- `cuik_molmaker` is not a CUDA kernel. The project README says it runs on any CPU. This image installs conda-forge `cuik_molmaker=0.3.1`. There is no apex or flash-attn dependency in `environment.yml`.
- There is no `--device cpu` flag. `--no_cuda` is the off switch (`kermt/util/parsing.py` `modify_predict_args`: `args.cuda = not args.no_cuda and torch.cuda.is_available()`).

The published CLI still cannot start on a machine with zero GPUs. `add_common_args` sets `--gpu` default `0` with `choices=list(range(torch.cuda.device_count()))`. With no device that choice list is empty, so argparse rejects the default before `--no_cuda` is applied. This Space does not use that parser. It calls `make_predictions` with `cuda=False` and `gpu=None`.

## Hardware and cost

**Hardware: CPU Basic.** 2 vCPU, 16 GB RAM, no GPU, 50 GB disk. Hourly price **$0** on the Hugging Face Spaces hardware table as of 2026-12-14 ([Spaces overview](https://huggingface.co/docs/hub/spaces-overview)).

That hourly price is not the same as being able to create the Space. The same page says a new Gradio or Docker Space runs on compute and requires a paid plan (PRO for a personal account). A free personal account can host Static Spaces, and up to two Gradio Spaces on ZeroGPU. This directory is a Docker Space. It was not created or deployed. ZeroGPU is a different runtime and is not this image.

Fine-tuning does not run here. Train on an Alliance GPU (see `training/kermt-admet/README.md`), then mount the checkpoint.

### Latency

Not measured. This checkout has no PyTorch install and no fine-tuned checkpoint, so there is no timed forward pass.

What the hardware implies: CPU Basic is 2 vCPU. The encoder is about 70M parameters and a drug-like molecule is a few dozen atoms. After the process is warm, one molecule is expected to take on the order of seconds, not milliseconds. The first request after the Space wakes also loads the checkpoint (hundreds of megabytes), which is tens of seconds before any score is returned. The ParetoMol client waits 120 seconds per request and sends 8 SMILES at a time for that reason. A batch that is still running at 120 seconds is cut off by the client. That bound is a timeout, not a benchmark.

## Checkpoint

The container reads `CHECKPOINT_PATH`. The default is `/data/kermt-admet/model.pt`, which is Hugging Face persistent storage. Point `CHECKPOINT_PATH` at the file `train.py` copied to `checkpoints/oral-profile/model.pt`.

If that file is missing, `GET /health` and `POST /predict` return HTTP 503:

```json
{
  "task_heads": false,
  "error": "No fine-tuned KERMT checkpoint is mounted. ..."
}
```

If the file is the pretrained backbone (`has_task_ffn` false: no `mol_atom_from_atom_ffn.` / `mol_atom_from_bond_ffn.` weights), the same routes return 503 and say so. The service does not score SMILES from embeddings.

## API

`GET /health` when a fine-tuned checkpoint is loaded:

```json
{
  "status": "ok",
  "task_heads": true,
  "backbone": "nvidia/NV-KERMT-70M-v2-1",
  "endpoints": ["HIA_Hou", "BBB_Martins", "Pgp_Broccatelli", "Bioavailability_Ma"]
}
```

`POST /predict`

```json
{ "smiles": ["CCO"], "names": ["ethanol"] }
```

```json
{
  "results": [
    {
      "name": "ethanol",
      "smiles": "CCO",
      "HIA_Hou": 0.91,
      "BBB_Martins": 0.12,
      "Pgp_Broccatelli": 0.04,
      "Bioavailability_Ma": 0.77
    }
  ],
  "properties": ["HIA_Hou", "BBB_Martins", "Pgp_Broccatelli", "Bioavailability_Ma"],
  "task_heads": true,
  "backbone": "nvidia/NV-KERMT-70M-v2-1",
  "version": "kermt-oral-profile"
}
```

The numbers above are the shape, not a measured prediction. Real values are sigmoid probabilities in `[0, 1]` from `task.predict.make_predictions` (the function behind `python main.py predict`). An unparseable SMILES is returned without those fields. They are not filled with zeros.

The oral-profile checkpoint was trained with `--features_generator rdkit_2d_normalized_cuik_molmaker` and `--use_cuikmolmaker_featurization`. Predict uses the flags stored in the checkpoint (`load_checkpoint_for_prediction` rejects a mismatch).

## Build

The Space builds `Dockerfile` in this directory. It clones KERMT `v2.1.0` at `5134ace11f9448d2f6a9cfe57c003f042611c840` and installs CPU `pytorch`, `rdkit=2025.09.1`, and `cuik_molmaker=0.3.1` from conda-forge. The image fails its build if `torch.version.cuda` is set. `python spaces/kermt-api/test_response.py` checks the JSON shape without a GPU.
