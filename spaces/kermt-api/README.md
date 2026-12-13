# KERMT prediction Space

ParetoMol can call a fine-tuned KERMT service in addition to the ADMET-AI Space. This directory documents that contract. It does not ship a Docker image, because there is no NVIDIA checkpoint that returns ADMET numbers.

## What NVIDIA published

| Item | Value |
| --- | --- |
| Backbone | [`nvidia/NV-KERMT-70M-v2-1`](https://huggingface.co/nvidia/NV-KERMT-70M-v2-1) (`kermt_contrastive_v2.1.pt`, ~283 MB) |
| Previous weights | [`nvidia/NV-KERMT-70M-v2`](https://huggingface.co/nvidia/NV-KERMT-70M-v2) |
| Code | [NVIDIA-BioNeMo/KERMT](https://github.com/NVIDIA-BioNeMo/KERMT) v2.1.0 |
| Task | Pretrained graph transformer. Embeddings are 800-d readouts and a 512-d latent. |

The model card says the checkpoint is a starting point for fine-tuning. Property prediction is defined only after task-specific heads are trained. The upstream `kermt-infer` skill rejects a pretrained checkpoint (`has_task_ffn: false`) and tells you to fine-tune first. Embedding extraction (`kermt-embed`) needs a CUDA GPU (the skill asks for CUDA 12.6 and at least 4 GB of VRAM). A free `cpu-basic` Space cannot run that stack, and this repo will not serve invented endpoint values from those embeddings.

No public NVIDIA fine-tune, demo, or Space returns per-endpoint ADMET numbers from SMILES. A third-party checkpoint, [`SynapG/dr-good-kermt-admet`](https://huggingface.co/SynapG/dr-good-kermt-admet), is gated, undertrained, licensed for non-commercial research, and is not the Contrastive KERMT v2.1 release. It is not wired in.

## When you have a fine-tune

Train with the KERMT repository (`python main.py finetune`) on a labeled CSV whose columns are the endpoints you want. Then serve `python main.py predict` behind HTTP. Hardware follows the NVIDIA card: a GPU is what the inference skill supports.

Suggested Space name, matching the existing pattern: `IlkhamFY/kermt-api` → `https://ilkhamfy-kermt-api.hf.space`. Do not point the ADMET-AI override (`admetai_endpoint`, personal Space, or local server) at this service. The app stores the KERMT URL separately (`kermt_endpoint`).

### `GET /health`

```json
{ "status": "ok", "task_heads": true, "backbone": "nvidia/NV-KERMT-70M-v2-1", "endpoints": ["your_column"] }
```

Return `task_heads: false` when the process only loaded the pretrained backbone. The app treats that as not connected.

### `POST /predict`

Request, same shape as ADMET-AI:

```json
{ "smiles": ["CCO"], "names": ["ethanol"] }
```

Response: one object per molecule, with **only the columns the checkpoint emits**. Names must be the fine-tune's own column names, not the 41 TDC names, unless that fine-tune was actually trained on those labels.

```json
{
  "results": [
    { "name": "ethanol", "smiles": "CCO", "kinetic_logSaq": -1.2 }
  ],
  "properties": ["kinetic_logSaq"],
  "version": "your-finetune-id",
  "backbone": "nvidia/NV-KERMT-70M-v2-1"
}
```

Do not include embedding arrays in `results`. If you have no task heads, respond with an error instead of numbers:

```json
{ "task_heads": false, "error": "pretrained backbone has no ADMET heads" }
```

ParetoMol copies finite scalar fields onto the molecule and into the Pareto objectives. Missing endpoints stay missing. They are not filled with zeros and they are not labelled as the ADMET-AI TDC panel.
