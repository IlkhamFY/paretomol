"""Official 22 TDC ADMET Group endpoints and exact metrics (from tdc/metadata.py)."""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class EndpointSpec:
    name: str               # canonical TDC admet_group name (lowercase)
    dataset_type: str       # "classification" or "regression"
    tdc_metric: str         # "roc-auc", "pr-auc", "mae", "spearman"
    kermt_metric: str       # "auc", "prc-auc", "mae", "spearmanr"
    kermt_loss: str | None  # None for classification, "mae" or "mse" for regression
    higher_is_better: bool


ENDPOINTS_22: tuple[EndpointSpec, ...] = (
    # Absorption (6)
    EndpointSpec("caco2_wang", "regression", "mae", "mae", "mae", False),
    EndpointSpec("hia_hou", "classification", "roc-auc", "auc", None, True),
    EndpointSpec("pgp_broccatelli", "classification", "roc-auc", "auc", None, True),
    EndpointSpec("bioavailability_ma", "classification", "roc-auc", "auc", None, True),
    EndpointSpec("lipophilicity_astrazeneca", "regression", "mae", "mae", "mae", False),
    EndpointSpec("solubility_aqsoldb", "regression", "mae", "mae", "mae", False),
    # Distribution (3)
    EndpointSpec("bbb_martins", "classification", "roc-auc", "auc", None, True),
    EndpointSpec("ppbr_az", "regression", "mae", "mae", "mae", False),
    EndpointSpec("vdss_lombardo", "regression", "spearman", "spearmanr", "mse", True),
    # Metabolism (6)
    EndpointSpec("cyp2c9_veith", "classification", "pr-auc", "prc-auc", None, True),
    EndpointSpec("cyp2d6_veith", "classification", "pr-auc", "prc-auc", None, True),
    EndpointSpec("cyp3a4_veith", "classification", "pr-auc", "prc-auc", None, True),
    EndpointSpec("cyp2c9_substrate_carbonmangels", "classification", "pr-auc", "prc-auc", None, True),
    EndpointSpec("cyp2d6_substrate_carbonmangels", "classification", "pr-auc", "prc-auc", None, True),
    EndpointSpec("cyp3a4_substrate_carbonmangels", "classification", "roc-auc", "auc", None, True),
    # Excretion (3)
    EndpointSpec("half_life_obach", "regression", "spearman", "spearmanr", "mse", True),
    EndpointSpec("clearance_hepatocyte_az", "regression", "spearman", "spearmanr", "mse", True),
    EndpointSpec("clearance_microsome_az", "regression", "spearman", "spearmanr", "mse", True),
    # Toxicity (4)
    EndpointSpec("ld50_zhu", "regression", "mae", "mae", "mae", False),
    EndpointSpec("herg", "classification", "roc-auc", "auc", None, True),
    EndpointSpec("ames", "classification", "roc-auc", "auc", None, True),
    EndpointSpec("dili", "classification", "roc-auc", "auc", None, True),
)

ENDPOINT_BY_NAME: dict[str, EndpointSpec] = {e.name: e for e in ENDPOINTS_22}
CLASSIFICATION_ENDPOINTS: tuple[EndpointSpec, ...] = tuple(e for e in ENDPOINTS_22 if e.dataset_type == "classification")
REGRESSION_ENDPOINTS: tuple[EndpointSpec, ...] = tuple(e for e in ENDPOINTS_22 if e.dataset_type == "regression")
TDC_SEEDS: tuple[int, ...] = (1, 2, 3, 4, 5)
