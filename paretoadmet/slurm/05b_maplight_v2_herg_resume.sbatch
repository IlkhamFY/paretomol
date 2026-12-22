#!/bin/bash
#SBATCH --job-name=maplight_v2_herg_resume
#SBATCH --account=def-YOUR_ACCOUNT_cpu
#SBATCH --cpus-per-task=8
#SBATCH --mem=32G
#SBATCH --time=04:00:00
#SBATCH --output=logs/%x_%j.out
set -euo pipefail

EP="herg"
echo "=== Resuming maplight_v2 ${EP} (seeds 4,5) on $(hostname) at $(date) ==="

export PYTHONNOUSERSITE=1
export OMP_NUM_THREADS=${SLURM_CPUS_PER_TASK:-8}
export OPENBLAS_NUM_THREADS=1
export MKL_NUM_THREADS=1
export TMPDIR=${PARETOADMET_ROOT:-$PWD}/scratch/tmp
mkdir -p ${PARETOADMET_ROOT:-$PWD}/scratch/tmp

module --force purge
module load StdEnv/2023 python/3.11 scipy-stack rdkit/2025.09.1 arrow
source ${PARETOADMET_ROOT:-$PWD}/venv/bin/activate

cd ${PARETOADMET_ROOT:-$PWD}/scripts/v2

python maplight_v2_resume.py \
  --endpoint "${EP}" \
  --results-root ${PARETOADMET_ROOT:-$PWD}/results \
  --out-root ${PARETOADMET_ROOT:-$PWD}/results/v2/maplight_v2 \
  --tdc-data-dir ${PARETOADMET_ROOT:-$PWD}/tdc_data \
  --pca-dim 128 \
  --threads "${SLURM_CPUS_PER_TASK:-8}" \
  --skip-full-emb-above 0
