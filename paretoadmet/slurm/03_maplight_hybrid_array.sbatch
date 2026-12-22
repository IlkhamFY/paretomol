#!/bin/bash
#SBATCH --job-name=kermt22_hyb
#SBATCH --account=def-YOUR_ACCOUNT_cpu
#SBATCH --cpus-per-task=8
#SBATCH --mem=32G
#SBATCH --time=04:00:00
#SBATCH --array=0-21%8
#SBATCH --output=logs/%x_%A_%a.out
set -euo pipefail
export PYTHONNOUSERSITE=1
module --force purge
module load StdEnv/2023 python/3.11 scipy-stack rdkit/2025.09.1 arrow
source ${PARETOADMET_ROOT:-$PWD}/venv/bin/activate
cd ${PARETOADMET_ROOT:-$PWD}/scripts
python maplight_kermt_hybrid.py --endpoint-index ${SLURM_ARRAY_TASK_ID} --results-root ${PARETOADMET_ROOT:-$PWD}/results --tdc-data-dir ${PARETOADMET_ROOT:-$PWD}/tdc_data --n-folds 5
