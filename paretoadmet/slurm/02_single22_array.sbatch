#!/bin/bash
#SBATCH --job-name=kermt22_st
#SBATCH --account=def-YOUR_ACCOUNT_gpu
#SBATCH --gpus-per-node=h100:1
#SBATCH --cpus-per-task=6
#SBATCH --mem=48G
#SBATCH --time=12:00:00
#SBATCH --array=0-21%6
#SBATCH --output=logs/%x_%A_%a.out
set -euo pipefail
export PYTHONNOUSERSITE=1
# Hugging Face cache kept inside the working root, offline
export HF_HOME=${PARETOADMET_ROOT:-$PWD}/cache/hf"
export HF_HUB_OFFLINE=1"
export PYTHONPATH=${PARETOADMET_ROOT:-$PWD}/cuik_pkg/lib/python3.11/site-packages${PYTHONPATH:+:$PYTHONPATH}
module --force purge
module load StdEnv/2023 python/3.11 scipy-stack rdkit/2025.09.1 arrow cuda/12.9
source ${PARETOADMET_ROOT:-$PWD}/venv/bin/activate
cd ${PARETOADMET_ROOT:-$PWD}/scripts
python kermt_tdc22.py --mode single --endpoint-index ${SLURM_ARRAY_TASK_ID} --work-dir ${PARETOADMET_ROOT:-$PWD} --kermt-repo ${PARETOADMET_ROOT:-$PWD}/kermt --paretomol-kermt-dir ${PARETOADMET_ROOT:-$PWD}/paretomol/training/kermt-admet --backbone ${PARETOADMET_ROOT:-$PWD}/models/NV-KERMT-70M-v2-1/kermt_contrastive_v2.1.pt --tdc-data-dir ${PARETOADMET_ROOT:-$PWD}/tdc_data --n-folds 5 --epochs 30 --batch-size 32
