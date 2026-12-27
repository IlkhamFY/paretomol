<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/paretoadmet_logo_dark.svg">
  <img alt="ParetoADMET" src="assets/paretoadmet_logo_light.svg" width="360">
</picture>

# ParetoADMET

Three-stream ADMET prediction engine for the 22 Therapeutics Data Commons (TDC) ADMET benchmark endpoints. Part of [ParetoMol](https://paretomol.com).

ParetoADMET is the subject of a Commit manuscript for RSC *Digital Discovery*: "Commit: ParetoMol: a free web application for multi-objective pareto analysis of molecular safety and pharmacokinetics".

## Overview

ParetoADMET combines three models built on the NVIDIA NV-KERMT-70M-v2-1 backbone:

1. **Stream 1, fine-tuned KERMT.** Single-task fine-tuning of NV-KERMT-70M-v2-1 per endpoint, five-fold cross-validation within each TDC seed.
2. **Stream 2, MapLight v2 gradient-boosted trees.** True MapLight features (count Morgan, count Avalon, ErG, 200 RDKit 2D descriptors) plus PCA-128 projections of strictly out-of-fold (OOF) KERMT embeddings, trained with CatBoost and LightGBM.
3. **Stream 3, frozen-KERMT residual MLP.** A residual multilayer perceptron head on frozen pretrained KERMT embeddings, per-seed Bemis-Murcko scaffold five-fold CV.

A convex blend on the 2-simplex, with weights and prediction transform selected only on scaffold-OOF predictions, combines the three streams. The MapLight-family member used in the blend is chosen per endpoint and seed by its OOF score. No test label enters model or weight selection.

On the official scaffold test splits of the 22 TDC ADMET endpoints (five TDC seeds), ParetoADMET:

- ranks **first on 8 of 22** TDC leaderboards,
- ranks in the **top three on 13 of 22**,
- **outperforms the ADMET-AI** leaderboard entry (Chemprop-RDKit) on **all 22**.

Known limitation: the three streams did not share one set of scaffold folds. Stream 1 used random folds and the Stream 2 folds were fixed from the seed-1 ordering. `scripts/v2/kermt_scaffold_cv.py` and `scripts/v2/maplight_v2_scaffold.py` implement the unified per-seed scaffold-CV rerun; their results are not part of this release.

## Benchmark

Test scores are means ± standard deviations over the five TDC seeds. Lower is better for MAE; higher is better for AUROC, AUPRC and Spearman. Bold marks ParetoADMET scores and ranks in the top three. The TDC rank is the position of ParetoADMET among the leaderboard entries plus itself.

| Category | Endpoint | Metric | Train_val | Test | Stream 1 | Stream 2 | Stream 3 | ParetoADMET | ADMET-AI | TDC rank |
|---|---|---|---|---|---|---|---|---|---|---|
| Absorption | caco2_wang | MAE | 728 | 182 | 0.311 ± 0.011 | 0.277 ± 0.005 | 0.325 ± 0.015 | 0.297 ± 0.012 | 0.330 ± 0.024 | 8 |
| Absorption | hia_hou | AUROC | 461 | 117 | 0.991 ± 0.002 | 0.985 ± 0.002 | 0.992 ± 0.002 | **0.992 ± 0.003** | 0.981 ± 0.002 | **2** |
| Absorption | pgp_broccatelli | AUROC | 973 | 245 | 0.944 ± 0.002 | 0.932 ± 0.003 | 0.931 ± 0.007 | **0.943 ± 0.002** | 0.886 ± 0.016 | **1** |
| Absorption | bioavailability_ma | AUROC | 512 | 128 | 0.728 ± 0.011 | 0.734 ± 0.008 | 0.716 ± 0.009 | 0.731 ± 0.007 | 0.667 ± 0.068 | 6 |
| Absorption | lipophilicity_astrazeneca | MAE | 3,360 | 840 | 0.400 ± 0.002 | 0.515 ± 0.006 | 0.481 ± 0.003 | **0.404 ± 0.002** | 0.467 ± 0.006 | **1** |
| Absorption | solubility_aqsoldb | MAE | 7,985 | 1,997 | 0.692 ± 0.003 | 0.790 ± 0.008 | 0.709 ± 0.003 | **0.686 ± 0.002** | 0.761 ± 0.025 | **1** |
| Distribution | bbb_martins | AUROC | 1,624 | 406 | 0.929 ± 0.002 | 0.921 ± 0.002 | 0.911 ± 0.005 | **0.932 ± 0.001** | 0.869 ± 0.027 | **1** |
| Distribution | ppbr_az | MAE | 2,231 | 559 | 6.751 ± 0.071 | 7.638 ± 0.070 | 7.727 ± 0.080 | **6.757 ± 0.055** | 8.288 ± 0.173 | **1** |
| Distribution | vdss_lombardo | Spearman | 904 | 226 | 0.581 ± 0.025 | 0.706 ± 0.007 | 0.625 ± 0.011 | **0.701 ± 0.005** | 0.389 ± 0.075 | **3** |
| Metabolism | cyp2c9_veith | AUPRC | 9,673 | 2,419 | 0.812 ± 0.001 | 0.800 ± 0.002 | 0.779 ± 0.004 | 0.812 ± 0.002 | 0.777 ± 0.003 | 5 |
| Metabolism | cyp2d6_veith | AUPRC | 10,504 | 2,626 | 0.710 ± 0.004 | 0.725 ± 0.005 | 0.673 ± 0.005 | **0.727 ± 0.003** | 0.673 ± 0.007 | **3** |
| Metabolism | cyp3a4_veith | AUPRC | 9,861 | 2,467 | 0.894 ± 0.001 | 0.886 ± 0.002 | 0.874 ± 0.002 | 0.897 ± 0.001 | 0.876 ± 0.003 | 4 |
| Metabolism | cyp2c9_substrate_carbonmangels | AUPRC | 534 | 135 | 0.446 ± 0.008 | 0.428 ± 0.010 | 0.426 ± 0.007 | 0.434 ± 0.016 | 0.400 ± 0.008 | 5 |
| Metabolism | cyp2d6_substrate_carbonmangels | AUPRC | 532 | 135 | 0.719 ± 0.008 | 0.705 ± 0.006 | 0.674 ± 0.006 | 0.713 ± 0.005 | 0.686 ± 0.031 | 4 |
| Metabolism | cyp3a4_substrate_carbonmangels | AUROC | 535 | 135 | 0.648 ± 0.005 | 0.655 ± 0.007 | 0.609 ± 0.016 | 0.644 ± 0.004 | 0.619 ± 0.030 | 7 |
| Excretion | half_life_obach | Spearman | 532 | 135 | 0.418 ± 0.028 | 0.552 ± 0.017 | 0.536 ± 0.014 | **0.557 ± 0.010** | 0.239 ± 0.019 | **3** |
| Excretion | clearance_hepatocyte_az | Spearman | 970 | 243 | 0.441 ± 0.010 | 0.469 ± 0.030 | 0.479 ± 0.016 | **0.488 ± 0.008** | 0.430 ± 0.021 | **3** |
| Excretion | clearance_microsome_az | Spearman | 881 | 221 | 0.623 ± 0.006 | 0.639 ± 0.009 | 0.605 ± 0.012 | **0.640 ± 0.003** | 0.599 ± 0.025 | **1** |
| Toxicity | ld50_zhu | MAE | 5,907 | 1,478 | 0.534 ± 0.004 | 0.612 ± 0.004 | 0.578 ± 0.007 | **0.537 ± 0.003** | 0.625 ± 0.022 | **1** |
| Toxicity | herg | AUROC | 523 | 132 | 0.827 ± 0.003 | 0.873 ± 0.006 | 0.813 ± 0.011 | 0.862 ± 0.008 | 0.840 ± 0.007 | 5 |
| Toxicity | ames | AUROC | 5,821 | 1,457 | 0.873 ± 0.003 | 0.875 ± 0.003 | 0.862 ± 0.004 | **0.879 ± 0.002** | 0.850 ± 0.004 | **1** |
| Toxicity | dili | AUROC | 379 | 96 | 0.907 ± 0.005 | 0.889 ± 0.007 | 0.892 ± 0.008 | 0.915 ± 0.002 | 0.887 ± 0.011 | 6 |

Source: `results/summary_all22.csv` (ParetoADMET = `clean_3stream_meta`, Stream 1 = `kermt_single_task`, Stream 3 = `frozen_resmlp`) and Table 1 of the Commit manuscript.

## Data

- Predictions on Hugging Face: [ilkhamfy/paretoadmet-predictions](https://huggingface.co/datasets/ilkhamfy/paretoadmet-predictions)
- Live app: [paretomol.com](https://paretomol.com). The workspace default is ParetoADMET hybrid mode: the live oral-profile Space serves four fine-tuned endpoints, and ADMET-AI fills the remaining panel. The 22-endpoint ParetoADMET engine is not served by that Space.
- TDC ADMET benchmark data: [tdcommons.ai](https://tdcommons.ai)
- Backbone: [nvidia/NV-KERMT-70M-v2-1](https://huggingface.co/nvidia/NV-KERMT-70M-v2-1)

## Layout

```
paretoadmet/
  assets/        ParetoADMET logos (light, dark) and icon
  scripts/       endpoints_22.py, kermt_tdc22.py (Stream 1), maplight_kermt_hybrid.py
  scripts/v2/    maplight_v2_hybrid.py, maplight_v2_resume.py (Stream 2),
                 frozen_kermt_resmlp.py (Stream 3), clean_3stream_meta.py (blend),
                 kermt_scaffold_cv.py, maplight_v2_scaffold.py (unified scaffold-CV rerun)
  slurm/         Slurm job templates for Alliance clusters (Nibi)
  results/       summary_all22.csv, summary_all22.json,
                 predictions/<endpoint>/seed_<1-5>_preds.npz (110 files)
```

Each prediction file holds `tv_y` (train_val labels in that seed's train + valid order) and four test-set prediction arrays in official TDC test order: `test_clean_3stream_meta` (ParetoADMET), `test_clean_3stream_fixed`, `test_clean_5stream_meta`, and `test_blend_v2_kermt_realigned`.

## Reproduction

```bash
git clone https://github.com/IlkhamFY/paretomol
cd paretomol/paretoadmet
python -m venv venv && source venv/bin/activate
pip install -r requirements.txt
export PARETOADMET_ROOT="$PWD/work"   # holds kermt/, models/, tdc_data/, results/
```

Expected layout under `PARETOADMET_ROOT` (defaults to the current directory):

- `kermt/`: the [KERMT](https://github.com/NVIDIA-BioNeMo/KERMT) repository
- `paretomol/training/kermt-admet/`: the ParetoMol KERMT fine-tuning helpers
- `models/NV-KERMT-70M-v2-1/kermt_contrastive_v2.1.pt`: the pretrained backbone
- `tdc_data/`: TDC ADMET group data (downloaded by PyTDC on first use)

Pipeline order:

1. `slurm/01_smoke.sbatch`, then `slurm/02_single22_array.sbatch`: Stream 1 fine-tuning and OOF KERMT embeddings, written to `results/single/`.
2. `slurm/05_maplight_v2_array.sbatch`: Stream 2, written to `results/v2/maplight_v2/`. `slurm/05b_maplight_v2_herg_resume.sbatch` resumes hERG if a job hits its time limit.
3. `slurm/06_frozen_kermt_resmlp.sbatch`: Stream 3, written to `results/v2/frozen_resmlp/`.
4. Blend: `cd scripts/v2 && python clean_3stream_meta.py --tdc-data-dir "$PARETOADMET_ROOT/tdc_data" --out-root "$PARETOADMET_ROOT/results/v2/clean_3stream_meta"`.

Set `#SBATCH --account` in the templates to your allocation. Slurm does not expand shell variables in `#SBATCH` lines, so create the `logs/` directory before submitting. `slurm/03_maplight_hybrid_array.sbatch` runs the earlier MapLight hybrid baseline.

To recompute the reported scores from the released predictions with PyTDC:

```python
import numpy as np
from tdc.benchmark_group import admet_group
g = admet_group(path="tdc_data")
ep = "ames"
preds = [{ep: np.load(f"results/predictions/{ep}/seed_{s}_preds.npz")["test_clean_3stream_meta"]} for s in range(1, 6)]
print(g.evaluate_many(preds))
```

## Release status (v0.1)

This v0.1 release provides the full training, cross-validation and blending code and the five-seed TDC test predictions for all 22 endpoints. The full per-stream OOF arrays and saved model checkpoints will be added in v1.0 after cluster maintenance completes in January 2027. Until then, the blend can be reproduced from the saved per-stream outputs but trained models cannot be downloaded.

## License

MIT, the same as ParetoMol.

## Citation

```bibtex
@article{paretomol2026,
  author  = {Yabbarov, Ilkham and Vargas-Hern{\'a}ndez, Rodrigo A.},
  title   = {{ParetoMol}: a free web application for multi-objective pareto analysis of molecular safety and pharmacokinetics},
  journal = {Digital Discovery},
  year    = {2026},
  volume  = {5},
  number  = {10},
  pages   = {4231--4247},
  doi     = {10.1039/d6dd00366d}
}
```

ParetoADMET itself is described in the Commit manuscript "Commit: ParetoMol: a free web application for multi-objective pareto analysis of molecular safety and pharmacokinetics" (Digital Discovery, in preparation).
