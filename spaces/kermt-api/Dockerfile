# syntax=docker/dockerfile:1
# CPU-only serving image. No CUDA base image and no GPU PyTorch.
#
# KERMT v2.1.0 can score a fine-tuned checkpoint on CPU when the caller sets
# cuda=False and gpu=None. The references are in spaces/kermt-api/README.md.
# cuik-molmaker is a CPU C++ library. conda-forge cuik_molmaker 0.3.1 matches
# the >=0.3 pin in KERMT environment.yml. The conda-forge `pytorch` package
# is the CPU build unless pytorch-cuda is also installed. The assert below
# fails the image if a CUDA build was selected.

FROM python:3.11-slim-bookworm

ARG KERMT_COMMIT=5134ace11f9448d2f6a9cfe57c003f042611c840
ARG MICROMAMBA_VERSION=2.10.0-0

RUN apt-get update && apt-get install -y --no-install-recommends \
        git ca-certificates bzip2 curl \
    && rm -rf /var/lib/apt/lists/* \
    && curl -Ls "https://github.com/mamba-org/micromamba-releases/releases/download/${MICROMAMBA_VERSION}/micromamba-linux-64" \
        -o /usr/local/bin/micromamba \
    && chmod +x /usr/local/bin/micromamba

ENV MAMBA_ROOT_PREFIX=/opt/conda
ENV PATH="/opt/conda/bin:${PATH}"

RUN micromamba create -y -n kermt -c conda-forge \
        python=3.11 \
        pytorch \
        rdkit=2025.09.1 \
        "cuik_molmaker=0.3.1" \
        descriptastorus=2.7.0.4 \
        six numpy pandas scipy scikit-learn \
    && micromamba clean --all -y \
    && /opt/conda/envs/kermt/bin/pip install --no-cache-dir \
        "fastapi>=0.115" "uvicorn>=0.32" "pydantic>=2"

ENV PATH="/opt/conda/envs/kermt/bin:${PATH}"

RUN python -c "import torch; assert torch.version.cuda in (None, ''), repr(torch.version.cuda)"

RUN git clone --branch v2.1.0 --depth 1 https://github.com/NVIDIA-BioNeMo/KERMT.git /opt/KERMT \
    && test "$(git -C /opt/KERMT rev-parse HEAD)" = "${KERMT_COMMIT}"

# Same CCO check as the KERMT Dockerfile. It does not use a GPU.
RUN python - <<'PY'
from importlib.metadata import version
import numpy as np
import cuik_molmaker
onehot = cuik_molmaker.atom_onehot_feature_names_to_array(["atomic-number"])
atom_feats = cuik_molmaker.mol_featurizer(
    "CCO", onehot, np.array([]), np.array([]), False, False, True, False,
)[0]
assert atom_feats.shape[0] == 3, atom_feats.shape
print(f"cuik_molmaker {version('cuik_molmaker')} OK on CPU")
PY

ENV KERMT_REPO=/opt/KERMT
ENV PYTHONPATH=/opt/KERMT
ENV CHECKPOINT_PATH=/data/kermt-admet/model.pt

WORKDIR /app
COPY app.py response.py /app/

EXPOSE 7860
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "7860"]
