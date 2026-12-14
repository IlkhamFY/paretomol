#!/bin/bash
# Fine-tune the four TDC oral-profile endpoints on one Alliance GPU.
#
# Nibi (H100-80gb), from the Nibi cluster page:
#   --gpus-per-node=h100:1
# Narval (A100-40gb), from Using GPUs with Slurm:
#   sbatch --gpus-per-node=a100:1 ...
# Do not request an H100 MIG slice. The 10 GB and 20 GB slices are under the
# model card's 32 GB fine-tune recommendation. An A100-40gb is above it.
#
# Account is not hardcoded. Pass your own:
#   sbatch --account=def-YOURPI training/kermt-admet/alliance/finetune.sbatch
#
# Before submitting, export:
#   KERMT_SIF      path to the SIF built from alliance/kermt-v2.1.def
#   KERMT_WORKDIR  path to this ParetoMol checkout (holds the downloaded weights)
# Both must sit on $SCRATCH or $PROJECT, not only in memory. Compute nodes
# often have no route to the internet, so the login-node prep in the README
# has to finish first.

#SBATCH --job-name=kermt-oral
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=8
#SBATCH --mem=32G
#SBATCH --time=03:00:00
#SBATCH --gpus-per-node=h100:1
#SBATCH --output=kermt-oral-%j.out

set -euo pipefail

if [[ -z "${KERMT_SIF:-}" || -z "${KERMT_WORKDIR:-}" ]]; then
    echo "Set KERMT_SIF and KERMT_WORKDIR. See training/kermt-admet/README.md" >&2
    exit 1
fi
if [[ ! -f "${KERMT_SIF}" ]]; then
    echo "KERMT_SIF is not a file: ${KERMT_SIF}" >&2
    exit 1
fi

if ! command -v apptainer >/dev/null 2>&1; then
    module load apptainer
fi

cd "${KERMT_WORKDIR}"
apptainer exec --nv \
    --bind "${KERMT_WORKDIR}:/work" \
    --bind "${SLURM_TMPDIR:-/tmp}:/tmp" \
    "${KERMT_SIF}" \
    bash -lc 'cd /work && python training/kermt-admet/train.py'
