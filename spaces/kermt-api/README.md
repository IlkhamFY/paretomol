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

## Hardware and cost

The image is CUDA 12.6 plus the KERMT v2.1.0 conda env (`pytorch-gpu`, `cuik-molmaker`). A CPU Space cannot run it.

**Required tier: Nvidia T4 - small (`t4-small`).** One T4, 16 GB GPU memory, 4 vCPU, 15 GB RAM, 50 GB disk. **$0.40 per hour** while the Space is Starting or Running. Billing is per minute. Prices are the Hugging Face Space hardware table as of 2026-12-13 ([Spaces GPUs](https://huggingface.co/docs/hub/spaces-gpus)).

16 GB is above the KERMT inference skill's 4 GB floor and matches the Turing GPU the conda env is solved for (compute capability 7.5). The image is large. If the build does not fit on the 50 GB disk, use the next disk size rather than a CPU tier:

| Tier | GPU memory | Disk | Hourly price |
| --- | --- | --- | --- |
| `t4-small` | 16 GB | 50 GB | $0.40 |
| `t4-medium` | 16 GB | 100 GB | $0.60 |
| `l4x1` (1x L4) | 24 GB | 400 GB | $0.80 |

ZeroGPU is a different runtime and is not this image. Fine-tuning does not run here. Train on your own GPU, then mount the checkpoint.

Set a sleep time in the Space settings if you do not want an idle upgraded Space to bill all day.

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

The Space builds `Dockerfile` in this directory. It clones KERMT `v2.1.0` at `5134ace11f9448d2f6a9cfe57c003f042611c840` and creates the conda env from that repo's `environment.yml`. `python spaces/kermt-api/test_response.py` checks the JSON shape without a GPU.
