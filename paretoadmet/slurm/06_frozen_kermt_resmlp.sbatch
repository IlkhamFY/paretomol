#!/bin/bash
#SBATCH --job-name=kermt22_resmlp
#SBATCH --account=def-YOUR_ACCOUNT_gpu
#SBATCH --gpus-per-node=nvidia_h100_80gb_hbm3_1g.10gb:1
#SBATCH --cpus-per-task=4
#SBATCH --mem=16G
#SBATCH --time=2:00:00
#SBATCH --output=logs/%x_%j.out
set -euo pipefail

export PYTHONNOUSERSITE=1
# Hugging Face cache kept inside the working root, offline
export HF_HOME=${PARETOADMET_ROOT:-$PWD}/cache/hf"
export HF_HUB_OFFLINE=1"
export PYTHONPATH=${PARETOADMET_ROOT:-$PWD}/cuik_pkg/lib/python3.11/site-packages${PYTHONPATH:+:$PYTHONPATH}

module --force purge
module load StdEnv/2023 python/3.11 scipy-stack rdkit/2025.09.1 arrow cuda/12.9
source ${PARETOADMET_ROOT:-$PWD}/venv/bin/activate

mkdir -p ${PARETOADMET_ROOT:-$PWD}/results/v2/pretrained_kermt_emb
mkdir -p ${PARETOADMET_ROOT:-$PWD}/results/v2/frozen_resmlp

cd ${PARETOADMET_ROOT:-$PWD}/scripts/v2
python -u frozen_kermt_resmlp.py \
  --stage all \
  --work-dir ${PARETOADMET_ROOT:-$PWD} \
  --kermt-repo ${PARETOADMET_ROOT:-$PWD}/kermt \
  --backbone ${PARETOADMET_ROOT:-$PWD}/models/NV-KERMT-70M-v2-1/kermt_contrastive_v2.1.pt \
  --tdc-data-dir ${PARETOADMET_ROOT:-$PWD}/tdc_data \
  --emb-npz ${PARETOADMET_ROOT:-$PWD}/results/v2/pretrained_kermt_emb/kermt_v21_pretrained_3400.npz \
  --out-dir ${PARETOADMET_ROOT:-$PWD}/results/v2/frozen_resmlp \
  --epochs 30 \
  --warmup 5 \
  --n-folds 5
