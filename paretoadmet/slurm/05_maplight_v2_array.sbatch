#!/bin/bash
#SBATCH --job-name=maplight_v2
#SBATCH --account=def-YOUR_ACCOUNT_cpu
#SBATCH --cpus-per-task=8
#SBATCH --mem=32G
#SBATCH --time=04:00:00
#SBATCH --array=0-21%11
#SBATCH --output=logs/%x_%A_%a.out
set -euo pipefail

ENDPOINTS=(
  vdss_lombardo
  half_life_obach
  clearance_hepatocyte_az
  clearance_microsome_az
  dili
  bioavailability_ma
  herg
  caco2_wang
  cyp2c9_substrate_carbonmangels
  cyp2d6_substrate_carbonmangels
  cyp3a4_substrate_carbonmangels
  hia_hou
  pgp_broccatelli
  bbb_martins
  ppbr_az
  lipophilicity_astrazeneca
  ames
  ld50_zhu
  solubility_aqsoldb
  cyp3a4_veith
  cyp2c9_veith
  cyp2d6_veith
)

EP="${ENDPOINTS[${SLURM_ARRAY_TASK_ID}]}"
echo "=== Starting maplight_v2 task ${SLURM_ARRAY_TASK_ID}: ${EP} on $(hostname) at $(date) ==="

export PYTHONNOUSERSITE=1
export OMP_NUM_THREADS=${SLURM_CPUS_PER_TASK:-8}
export OPENBLAS_NUM_THREADS=1
export MKL_NUM_THREADS=1

module --force purge
module load StdEnv/2023 python/3.11 scipy-stack rdkit/2025.09.1 arrow
source ${PARETOADMET_ROOT:-$PWD}/venv/bin/activate

mkdir -p ${PARETOADMET_ROOT:-$PWD}/results/v2/maplight_v2
cd ${PARETOADMET_ROOT:-$PWD}/scripts/v2

python maplight_v2_hybrid.py \
  --endpoint "${EP}" \
  --results-root ${PARETOADMET_ROOT:-$PWD}/results \
  --out-root ${PARETOADMET_ROOT:-$PWD}/results/v2/maplight_v2 \
  --tdc-data-dir ${PARETOADMET_ROOT:-$PWD}/tdc_data \
  --pca-dim 128 \
  --threads "${SLURM_CPUS_PER_TASK:-8}" \
  --skip-full-emb-above 0
