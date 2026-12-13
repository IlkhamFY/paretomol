# syntax=docker/dockerfile:1
# Serving image for a fine-tuned KERMT checkpoint.
# The CUDA 12.6 base, Miniforge pin, and conda env match
# NVIDIA-BioNeMo/KERMT v2.1.0 Dockerfile (commit 5134ace11f9448d2f6a9cfe57c003f042611c840).
# KERMT's own image does not copy the source in; this file clones that commit
# so `task.predict` can be imported at runtime.

FROM nvidia/cuda:12.6.3-cudnn-devel-ubuntu22.04

ARG TARGETARCH
ARG KERMT_COMMIT=5134ace11f9448d2f6a9cfe57c003f042611c840

RUN apt-get update && apt-get install -y --no-install-recommends \
        wget git ca-certificates build-essential \
    && rm -rf /var/lib/apt/lists/*

ARG MINIFORGE_VERSION=26.3.2-3
ARG MINIFORGE_SHA256_X86_64=848194851a98903134187fbb4ab50efe87b003e0c0f808f97644b7524a62bf2c
ARG MINIFORGE_SHA256_AARCH64=2c113a69297e612b01ca0f320c22a3107a11f2ab9b573d79ac868a175945ce29
RUN case "${TARGETARCH}" in \
      amd64) MINIFORGE_ARCH=x86_64;  MINIFORGE_SHA256="${MINIFORGE_SHA256_X86_64}" ;; \
      arm64) MINIFORGE_ARCH=aarch64; MINIFORGE_SHA256="${MINIFORGE_SHA256_AARCH64}" ;; \
      *) echo "unsupported TARGETARCH='${TARGETARCH}'" >&2; exit 1 ;; \
    esac \
    && wget -q "https://github.com/conda-forge/miniforge/releases/download/${MINIFORGE_VERSION}/Miniforge3-${MINIFORGE_VERSION}-Linux-${MINIFORGE_ARCH}.sh" -O /tmp/miniforge.sh \
    && echo "${MINIFORGE_SHA256}  /tmp/miniforge.sh" | sha256sum --check --strict - \
    && /bin/bash /tmp/miniforge.sh -b -p /softwares/miniforge3 \
    && rm /tmp/miniforge.sh

ENV PATH="/softwares/miniforge3/envs/kermt/bin:/softwares/miniforge3/bin:${PATH}"
ENV LD_LIBRARY_PATH="/softwares/miniforge3/lib:${LD_LIBRARY_PATH}"
ENV CONDA_OVERRIDE_CUDA=12.6
ENV CONDA_OVERRIDE_CUDA_ARCH=7.5
ENV KERMT_REPO=/opt/KERMT
ENV PYTHONPATH=/opt/KERMT
ENV CUBLAS_WORKSPACE_CONFIG=:4096:8
# Override at deploy time. Hugging Face persistent storage is /data.
ENV CHECKPOINT_PATH=/data/kermt-admet/model.pt

RUN git clone --branch v2.1.0 --depth 1 https://github.com/NVIDIA-BioNeMo/KERMT.git /opt/KERMT \
    && test "$(git -C /opt/KERMT rev-parse HEAD)" = "${KERMT_COMMIT}"

RUN conda update -n base -y conda \
    && conda install -n base -y nvidia-virtual-packages \
    && conda env create -n kermt -f /opt/KERMT/environment.yml \
    && /softwares/miniforge3/envs/kermt/bin/python -m pip install \
        "fastapi>=0.115" "uvicorn>=0.32" "pydantic>=2" \
    && conda clean -afy

# Same import check as the KERMT Dockerfile: fail the build if cuik-molmaker
# cannot featurize, instead of failing on the first /predict.
RUN TARGETARCH="${TARGETARCH}" /softwares/miniforge3/envs/kermt/bin/python - <<'PY'
import os
from importlib.metadata import version
import numpy as np
import torch  # noqa: F401
import cuik_molmaker
from cuik_molmaker.mol_features import MoleculeFeaturizer  # noqa: F401
onehot = cuik_molmaker.atom_onehot_feature_names_to_array(["atomic-number"])
atom_feats = cuik_molmaker.mol_featurizer(
    "CCO", onehot, np.array([]), np.array([]), False, False, True, False,
)[0]
assert atom_feats.shape[0] == 3, atom_feats.shape
print(f"cuik_molmaker {version('cuik_molmaker')} OK for {os.environ['TARGETARCH']}")
PY

WORKDIR /app
COPY app.py response.py /app/

EXPOSE 7860
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "7860"]
