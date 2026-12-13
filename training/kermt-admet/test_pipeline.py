"""Stdlib tests for the oral-profile CSV merge and the finetune argv."""

from __future__ import annotations

import csv
import sys
import tempfile
import unittest
from argparse import Namespace
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from finetune_cmd import arch_argv_from_saved_args, build_finetune_argv  # noqa: E402
from splits import merge_labeled_splits, write_kermt_csv  # noqa: E402


TASKS = ("HIA_Hou", "BBB_Martins", "Pgp_Broccatelli", "Bioavailability_Ma")


def _empty():
    return {"train": [], "valid": [], "test": []}


class MergeTests(unittest.TestCase):
    def test_held_out_endpoint_keeps_the_molecule_out_of_train(self):
        per_task = {name: _empty() for name in TASKS}
        per_task["HIA_Hou"]["train"] = [("CCO", 1)]
        per_task["BBB_Martins"]["test"] = [("CCO", 0)]
        per_task["Pgp_Broccatelli"]["valid"] = [("CCC", 1)]
        per_task["Bioavailability_Ma"]["train"] = [("CCC", 0), ("CCN", 1)]
        merged = merge_labeled_splits(per_task, TASKS)

        train_smiles = [smiles for smiles, _ in merged["train"]]
        self.assertEqual(train_smiles, ["CCN"])
        self.assertEqual(merged["test"], [("CCO", {"HIA_Hou": 1.0, "BBB_Martins": 0.0})])
        self.assertEqual(
            merged["valid"],
            [("CCC", {"Pgp_Broccatelli": 1.0, "Bioavailability_Ma": 0.0})],
        )

    def test_missing_labels_are_empty_fields(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "train.csv"
            write_kermt_csv(path, [("CCO", {"HIA_Hou": 1.0})], TASKS)
            with path.open() as handle:
                rows = list(csv.reader(handle))
        self.assertEqual(rows[0], ["smiles", *TASKS])
        self.assertEqual(rows[1], ["CCO", "1", "", "", ""])
        self.assertNotIn("nan", rows[1])


class ArgvTests(unittest.TestCase):
    def test_finetune_command_matches_the_kermt_entrypoint(self):
        saved = Namespace(
            hidden_size=800.0,
            depth=6,
            num_attn_head=4,
            activation="PReLU",
            embedding_output_type="both",
            zero_pad_row=True,
            self_attention=False,
        )
        argv = build_finetune_argv(
            kermt_repo=Path("/opt/KERMT"),
            train_csv=Path("/data/train.csv"),
            val_csv=Path("/data/val.csv"),
            test_csv=Path("/data/test.csv"),
            checkpoint=Path("/model/kermt_contrastive_v2.1.pt"),
            save_dir=Path("/runs/finetune"),
            saved_args=saved,
        )
        self.assertEqual(argv[1:4], ["-u", "/opt/KERMT/main.py", "finetune"])
        joined = " ".join(argv)
        self.assertIn("--dataset_type classification", joined)
        self.assertIn("--metric auc", joined)
        self.assertIn("--checkpoint_path /model/kermt_contrastive_v2.1.pt", joined)
        self.assertIn("--separate_val_path /data/val.csv", joined)
        self.assertIn("--separate_test_path /data/test.csv", joined)
        self.assertIn("--no_features_scaling", joined)
        self.assertIn("--features_generator rdkit_2d_normalized_cuik_molmaker", joined)
        self.assertIn("--use_cuikmolmaker_featurization", joined)
        self.assertIn("--ffn_num_layers 3", joined)
        self.assertIn("--ffn_num_task_specific_layers 2", joined)
        self.assertIn("--ffn_task_specific_hidden_size 400", joined)
        self.assertIn("--keep_cli_args dropout bond_drop_rate dist_coff", joined)
        self.assertIn("--activation PReLU", joined)
        self.assertIn("--embedding_output_type both", joined)
        self.assertIn("--hidden_size 800", joined)
        self.assertNotIn("--self_attention", joined)
        self.assertNotIn("800.0", joined)

    def test_integer_arch_values_and_optional_self_attention(self):
        argv = arch_argv_from_saved_args(Namespace(
            hidden_size=800.0,
            self_attention=True,
            attn_hidden=4,
            attn_out=8,
            zero_pad_row=False,
        ))
        self.assertEqual(
            argv,
            ["--hidden_size", "800", "--self_attention", "--attn_hidden", "4",
             "--attn_out", "8", "--no-zero_pad_row"],
        )

    def test_refuses_a_checkpoint_that_already_has_a_different_head(self):
        saved = Namespace(
            hidden_size=800,
            depth=6,
            num_attn_head=4,
            activation="PReLU",
            embedding_output_type="both",
            num_tasks=200,
        )
        with self.assertRaises(ValueError):
            build_finetune_argv(
                kermt_repo=Path("/opt/KERMT"),
                train_csv=Path("train.csv"),
                val_csv=Path("val.csv"),
                test_csv=Path("test.csv"),
                checkpoint=Path("model.pt"),
                save_dir=Path("out"),
                saved_args=saved,
            )


if __name__ == "__main__":
    unittest.main()
