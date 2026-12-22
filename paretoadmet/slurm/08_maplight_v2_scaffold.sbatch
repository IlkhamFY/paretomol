#!/bin/bash
#SBATCH --job-name=maplight_scaf
#SBATCH --account=def-YOUR_ACCOUNT_cpu
#SBATCH --cpus-per-task=16
#SBATCH --mem=32G
#SBATCH --time=08:00:00
#SBATCH --array=0-21
#SBATCH --output=logs/%x_%A_%a.out
set -euo pipefail

export PYTHONNOUSERSITE=1
export OMP_NUM_THREADS=${SLURM_CPUS_PER_TASK:-16}
export OPENBLAS_NUM_THREADS=1
export MKL_NUM_THREADS=1
export XDG_CACHE_HOME=${PARETOADMET_ROOT:-$PWD}/scratch/cache
export TMPDIR=${PARETOADMET_ROOT:-$PWD}/scratch/tmp

mkdir -p "$TMPDIR" "$XDG_CACHE_HOME" ${PARETOADMET_ROOT:-$PWD}/results/v2/maplight_v2_scaffold

module --force purge
module load StdEnv/2023 python/3.11 scipy-stack rdkit/2025.09.1 arrow
source ${PARETOADMET_ROOT:-$PWD}/venv/bin/activate

echo "=== Starting maplight_v2_scaffold task ${SLURM_ARRAY_TASK_ID} on $(hostname) at $(date) ==="
cd ${PARETOADMET_ROOT:-$PWD}/scripts/v2

python -u maplight_v2_scaffold.py \
  --endpoint-index "${SLURM_ARRAY_TASK_ID}" \
  --kermt-root ${PARETOADMET_ROOT:-$PWD}/results/v2/kermt_scaffold \
  --out-root ${PARETOADMET_ROOT:-$PWD}/results/v2/maplight_v2_scaffold \
  --tdc-data-dir ${PARETOADMET_ROOT:-$PWD}/tdc_data \
  --pca-dim 128 \
  --n-cv-folds 5 \
  --threads "${SLURM_CPUS_PER_TASK:-16}" \
  --skip-full-emb-above 0
