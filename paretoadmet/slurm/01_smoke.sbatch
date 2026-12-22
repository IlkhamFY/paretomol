#!/bin/bash
#SBATCH --job-name=kermt_smoke
#SBATCH --account=def-YOUR_ACCOUNT_gpu
#SBATCH --gpus-per-node=h100:1
#SBATCH --cpus-per-task=6
#SBATCH --mem=32G
#SBATCH --time=01:00:00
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
nvidia-smi --query-gpu=name,memory.total --format=csv
python -c "import torch; print('torch', torch.__version__, 'cuda', torch.version.cuda, torch.cuda.is_available())"
cd ${PARETOADMET_ROOT:-$PWD}/scripts
T0=$(date +%s)
python kermt_tdc22.py --mode smoke --work-dir ${PARETOADMET_ROOT:-$PWD} --kermt-repo ${PARETOADMET_ROOT:-$PWD}/kermt --paretomol-kermt-dir ${PARETOADMET_ROOT:-$PWD}/paretomol/training/kermt-admet --backbone ${PARETOADMET_ROOT:-$PWD}/models/NV-KERMT-70M-v2-1/kermt_contrastive_v2.1.pt --tdc-data-dir ${PARETOADMET_ROOT:-$PWD}/tdc_data --epochs 30 --batch-size 32

echo "SMOKE_WALL_SECONDS=$(($(date +%s) - T0))"
