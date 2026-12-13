"""Response-shape tests. They do not load a checkpoint or invent scores."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from response import (  # noqa: E402
    prediction_payload,
    state_dict_has_task_heads,
)


class ResponseTests(unittest.TestCase):
    def test_oral_profile_probabilities_match_the_client_shape(self):
        payload = prediction_payload(
            ["CCO", "c1ccccc1"],
            ["ethanol", "benzene"],
            ["HIA_Hou", "BBB_Martins", "Pgp_Broccatelli", "Bioavailability_Ma"],
            [
                [0.91, 0.12, 0.04, 0.77],
                [0.98, 0.81, 0.22, 0.64],
            ],
        )
        self.assertEqual(payload["task_heads"], True)
        self.assertEqual(payload["backbone"], "nvidia/NV-KERMT-70M-v2-1")
        self.assertEqual(
            payload["properties"],
            ["HIA_Hou", "BBB_Martins", "Pgp_Broccatelli", "Bioavailability_Ma"],
        )
        self.assertEqual(payload["results"][0]["name"], "ethanol")
        self.assertEqual(payload["results"][0]["HIA_Hou"], 0.91)
        self.assertEqual(payload["results"][1]["Bioavailability_Ma"], 0.64)
        self.assertNotIn("embeddings", payload["results"][0])

    def test_invalid_smiles_omit_scores_instead_of_filling_them(self):
        payload = prediction_payload(
            ["CCO", "not-a-molecule"],
            ["ethanol", "bad"],
            ["HIA_Hou", "BBB_Martins"],
            [[0.5, 0.25], None],
        )
        self.assertEqual(payload["results"][1], {"name": "bad", "smiles": "not-a-molecule"})
        self.assertNotIn("HIA_Hou", payload["results"][1])

    def test_task_head_prefixes_match_the_kermt_validator(self):
        self.assertFalse(state_dict_has_task_heads(["kermt.encoder.weight", "decoder.output_projection.weight"]))
        self.assertTrue(state_dict_has_task_heads([
            "kermt.encoder.weight",
            "mol_atom_from_atom_ffn.1.weight",
            "mol_atom_from_bond_ffn.1.weight",
        ]))
        self.assertTrue(state_dict_has_task_heads(["module.mol_atom_from_atom_ffn.1.weight"]))


if __name__ == "__main__":
    unittest.main()
