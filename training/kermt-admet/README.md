# KERMT oral-profile fine-tune

This directory fine-tunes [nvidia/NV-KERMT-70M-v2-1](https://huggingface.co/nvidia/NV-KERMT-70M-v2-1) on four Therapeutics Data Commons ADME endpoints, then saves a checkpoint that has task heads. The published NVIDIA weights do not. Nothing in this folder is a trained result: the checkpoint appears only after the command below finishes on a GPU.

The four endpoints are the Oral Profile columns in ParetoMol:

| Column | TDC set | Kind |
| --- | --- | --- |
| `HIA_Hou` | human intestinal absorption | classification |
| `BBB_Martins` | blood-brain barrier | classification |
| `Pgp_Broccatelli` | P-gp inhibition | classification |
| `Bioavailability_Ma` | oral bioavailability | classification |

Scores from the saved checkpoint are class probabilities in `[0, 1]`. In eval mode KERMT applies sigmoid and, when both readouts are used, averages them (`kermt/model/models.py`, `KermtFinetuneTask.forward`).

## What the command does

`train.py` does four things, in order:

1. Clones [NVIDIA-BioNeMo/KERMT](https://github.com/NVIDIA-BioNeMo/KERMT) tag `v2.1.0` (commit `5134ace11f9448d2f6a9cfe57c003f042611c840`) into `.kermt/`, unless `KERMT_REPO` already points at a checkout with `main.py`.
2. Downloads `nvidia/NV-KERMT-70M-v2-1` at revision `6a53abeb85e6ce8fa549c7bc6d6d4ed42ff0367b` (the pin in `skills/kermt-finetune/config/released_model.json`) into `models/NV-KERMT-70M-v2-1/`. The file used for training is `kermt_contrastive_v2.1.pt`.
3. Loads each endpoint with `tdc.single_pred.ADME` and `get_split(method="scaffold", seed=42, frac=[0.7, 0.1, 0.2])`. SMILES are RDKit-canonicalized and merged into `data/train.csv`, `data/val.csv`, and `data/test.csv`. A molecule that is in the test split of any endpoint is kept out of train for every endpoint, so one task's train label cannot leak through another's test split. Empty CSV fields are missing labels. KERMT masks those cells (`kermt/data/moldataset.py`).
4. Runs `python main.py finetune` in that checkout. That entrypoint builds a fresh FFN on the pretrained encoder (`kermt/util/utils.py` `load_checkpoint` skips head keys the backbone does not have) and writes the best weights to `runs/finetune/fold_0/model_0/model.pt`. The trunk is the README example (`--ffn_hidden_size 700 --ffn_num_layers 3`). Per-endpoint heads are the task-affinity example's `--ffn_num_task_specific_layers 2` and `--ffn_task_specific_hidden_size 400`, with no `--task_groups`, which gives each column its own head. `--keep_cli_args dropout bond_drop_rate dist_coff` keeps those three flags on the command line. `load_checkpoint` would otherwise copy them from the backbone (`KEEP_CLI_ALLOWED` in `kermt/util/utils.py`).

After the process exits 0, `train.py` checks that `model.pt` contains `mol_atom_from_atom_ffn.` or `mol_atom_from_bond_ffn.` weights (the `has_task_ffn` test in `skills/kermt-finetune/scripts/check_checkpoint.py`) and that `task_names` are the four columns above. Only then does it copy the file to `checkpoints/oral-profile/model.pt`.

Encoder flags (`--activation`, `--embedding_output_type`, `--hidden_size`, and the rest) are read from the checkpoint's saved args and appended to the command. `load_checkpoint` copies those keys from the checkpoint anyway, and the finetune parser defaults (`activation=ReLU`, `embedding_output_type=atom`) are not the v2.1 backbone. If the saved args are missing one of those keys, or already contain a different `num_tasks` or FFN shape, `train.py` exits before launching training.

The exact argv is also written to `runs/finetune-argv.txt`. The classification flags that do not depend on the checkpoint are:

```bash
python -u /path/to/KERMT/main.py finetune \
  --data_path data/train.csv \
  --separate_val_path data/val.csv \
  --separate_test_path data/test.csv \
  --save_dir runs/finetune \
  --checkpoint_path models/NV-KERMT-70M-v2-1/kermt_contrastive_v2.1.pt \
  --dataset_type classification \
  --metric auc \
  --split_type scaffold_balanced \
  --ensemble_size 1 \
  --num_folds 1 \
  --epochs 30 \
  --batch_size 32 \
  --init_lr 1e-4 \
  --max_lr 1e-4 \
  --final_lr 2e-5 \
  --dropout 0.0 \
  --bond_drop_rate 0.1 \
  --dist_coff 0.15 \
  --seed 0 \
  --no_features_scaling \
  --features_generator rdkit_2d_normalized_cuik_molmaker \
  --rdkit2D_normalization_type fast \
  --use_cuikmolmaker_featurization \
  --show_individual_scores \
  --ffn_hidden_size 700 \
  --ffn_num_layers 3 \
  --ffn_num_task_specific_layers 2 \
  --ffn_task_specific_hidden_size 400 \
  --keep_cli_args dropout bond_drop_rate dist_coff
```

`--separate_val_path` and `--separate_test_path` are the TDC scaffold splits. With both set, `task/train.py` `load_data` does not split the train file again. `--split_type` is still required by the parser.

## Environment

Use the KERMT v2.1.0 conda env. The image base is CUDA 12.6 (`nvidia/cuda:12.6.3-cudnn-devel-ubuntu22.04` in that repo's Dockerfile). `environment.yml` installs `pytorch-gpu=2.15.0`, RDKit, and `cuik_molmaker`.

```bash
git clone --branch v2.1.0 https://github.com/NVIDIA-BioNeMo/KERMT.git
cd KERMT
# No GPU on the machine that solves the env: the KERMT README tells you to set this.
export CONDA_OVERRIDE_CUDA=12.6
export CONDA_OVERRIDE_CUDA_ARCH=7.5
conda install -n base nvidia-virtual-packages
conda env create -n kermt -f environment.yml
conda activate kermt
```

From this ParetoMol checkout, still inside that env:

```bash
pip install -r training/kermt-admet/requirements.txt
```

That adds PyTDC. `huggingface_hub` is already in the KERMT env.

GPU: `python main.py finetune` refuses to parse `--gpu` unless CUDA devices are visible. The KERMT finetune skill asks for at least 8 GB of VRAM at the default batch size of 32, and says to lower `--batch-size` when VRAM is tighter. The model card asks for at least 32 GB for fine-tuning. Compute capability 7.5 (Turing) or newer. One GPU is enough; do not set `WORLD_SIZE` unless you want the DDP path.

`CUBLAS_WORKSPACE_CONFIG=:4096:8` is set by `train.py` because `main.py` turns on deterministic algorithms.

## Runtime

The KERMT finetune skill describes this stage as minutes to hours on one GPU. These four TDC sets are a few thousand molecules together, trained for 30 epochs at batch size 32. Expect that range on an L4 or T4, and longer if you drop the batch size. This checkout was not trained, so that is not a measured wall time.

## The command that writes the checkpoint

From the ParetoMol repo, with the `kermt` conda env active and a GPU visible:

```bash
python training/kermt-admet/train.py
```

Optional: `--epochs`, `--batch-size`, `--seed`, `--out`. The default output is `training/kermt-admet/checkpoints/oral-profile/model.pt`. Mount that file in the Space described in `spaces/kermt-api/README.md`.

`python training/kermt-admet/test_pipeline.py` checks the CSV merge and the argv without a GPU or a download.

## Alliance Canada (Nibi or Narval)

Do not install Miniconda or Anaconda on `/home`, `/project`, or `/scratch`. Alliance's Python page tells you to use `virtualenv` and `pip install --no-index` against their wheels, and their container guidance is to run a conda stack only inside Apptainer. KERMT's `environment.yml` is a conda env (`pytorch-gpu`, `cuik_molmaker`), and no Alliance wheel was checked in for that stack, so the job uses the image in `alliance/kermt-v2.1.def`. CUDA 12.6 is the userspace of that image (`nvidia/cuda:12.6.3-cudnn-devel-ubuntu22.04`, the KERMT v2.1.0 Dockerfile). This README does not name a `cuda/12.x` module: the Alliance GPU page that was readable did not list one to load, and inventing `cuda/12.6` or `cuda/12.9` would be a guess. `apptainer exec --nv` binds the host driver. On a GPU node, `nvidia-smi` must show a driver that supports CUDA 12.6 before the job can use the image.

GPU types, from Alliance docs checked on 2026-12-14:

| Cluster | Login | GPU | Slurm request |
| --- | --- | --- | --- |
| Nibi | `nibi.alliancecan.ca` | H100-80gb | `--gpus-per-node=h100:1` |
| Narval | `narval.alliancecan.ca` | A100-40gb | `--gpus-per-node=a100:1` |

Nibi also offers H100 MIG slices (`h100_1g.10gb`, `h100_2g.20gb`, `h100_3g.40gb`). Do not use the 10 GB or 20 GB slices. The model card asks for at least 32 GB to fine-tune. One full H100 or one A100-40gb is the request. The script asks for 8 CPUs and 32 GB of RAM, under the per-GPU core caps on the Alliance GPU page (Nibi 14, Narval 12). `--time=03:00:00` is a ceiling for a few thousand molecules and 30 epochs, not a measured runtime. The wall time is still "minutes to hours on one GPU".

What you type on the login node. Replace `def-YOURPI` with your allocation. The SIF belongs on `$SCRATCH` (home quota will not hold it).

```bash
ssh USER@nibi.alliancecan.ca
module load apptainer
cd "$SCRATCH"
git clone --branch cursor/kermt-admet-backend-da60 --depth 1 \
    https://github.com/IlkhamFY/paretomol.git
cd paretomol
apptainer build "$SCRATCH/kermt-v2.1.0.sif" training/kermt-admet/alliance/kermt-v2.1.def
```

If `module load apptainer` says the module is missing, run `module spider apptainer` and load the name it prints. Do not guess a version suffix.

The next command is the download. It runs on the login node, which has a network and no GPU. `train.py` fetches the weights and writes the CSVs, then exits because no CUDA device is visible. That exit is expected. It must not be treated as a finished training run. Confirm the two paths exist before you submit.

```bash
apptainer exec --bind "$SCRATCH/paretomol:/work" \
    "$SCRATCH/kermt-v2.1.0.sif" \
    bash -lc 'cd /work && python training/kermt-admet/train.py'
ls training/kermt-admet/models/NV-KERMT-70M-v2-1/kermt_contrastive_v2.1.pt
ls training/kermt-admet/data/train.csv
```

Then submit. Nibi:

```bash
export KERMT_SIF="$SCRATCH/kermt-v2.1.0.sif"
export KERMT_WORKDIR="$SCRATCH/paretomol"
sbatch --account=def-YOURPI training/kermt-admet/alliance/finetune.sbatch
```

Narval is the same script with the A100 type:

```bash
ssh USER@narval.alliancecan.ca
# same build and the same login-node download as above, then:
export KERMT_SIF="$SCRATCH/kermt-v2.1.0.sif"
export KERMT_WORKDIR="$SCRATCH/paretomol"
sbatch --account=def-YOURPI --gpus-per-node=a100:1 \
    training/kermt-admet/alliance/finetune.sbatch
```

The checkpoint lands at `training/kermt-admet/checkpoints/oral-profile/model.pt` inside `KERMT_WORKDIR`. Copy that file off the cluster. Nothing here submits the job for you, and this environment did not build the SIF.
