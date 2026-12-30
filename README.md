<p align="center">
  <img src=".github/logo-dark.svg" alt="ParetoMol" height="68">
</p>

<p align="center"><strong>Multi-objective Pareto analysis of drug-like molecules. Local-first in your browser.</strong></p>

<p align="center"><a href="https://paretomol.com"><img src="https://img.shields.io/badge/Live-paretomol.com-798F81?style=flat-square" alt="Live"></a>&nbsp;&nbsp;<a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-7E9A89?style=flat-square" alt="AGPL-3.0"></a></p>

---

Paste SMILES, upload SDF/CSV/TSV, or fetch from ChEMBL. ParetoMol computes physicochemical properties in WebAssembly, identifies the Pareto-optimal subset across your chosen objectives, and provides 15 interactive views: Pareto fronts, uncertainty-aware fronts (`±σ`), BOILED-Egg, radar, MPO, scoring, make-ability & pricing, chemical space, parallel coordinates, activity cliffs, scaffolds & matched molecular pairs (MMP), similarity, statistics, and more. Predict 41 ADMET endpoints via ParetoADMET hybrid mode (NV-KERMT-70M oral Space + ADMET-AI + DrugBank approved percentiles) and fold them back into Pareto analysis.

All chemistry, descriptors, Pareto ranking, MPO scoring, MMP analysis, and analog editing run client-side via [RDKit.js](https://github.com/rdkit/rdkit-js) WebAssembly. No accounts required. PubChem 3D conformers and vendor counts load automatically unless **Strict offline** is enabled; ADMET, make-ability, live pricing, and BYOK Copilot calls run only on demand. Live prices send the queried structures to MolPort. The hosted site uses cookieless pageview analytics (Plausible and GoatCounter) that never receive molecules or SMILES.

## Features

- **Decision model & uncertainty-aware Pareto** — non-dominated sorting over any property set with hard cutoffs, multi-front depth (`F1` / `1-2` / `1-3` / `All`), utopia-knee compromise rankings, pinned candidates, and Monte Carlo `±σ` robustness classification (`robust` / `sensitive` / `contender`)
- **ADMET & DrugBank percentiles** — ParetoADMET hybrid default (4 fine-tuned oral endpoints on `ilkhamfy-peppareto-api.hf.space` + ADMET-AI for the remaining 38), DrugBank approved percentile badges & `Raw | DrugBank %` safety radar toggle, one-click personal Space deploy, and PAINS / Brenk / NIH structural alerts
- **MPO, fragments & MMP** — inline `0–100` MPO desirability column (`Off | Oral | CNS | Active`) with hover breakdowns and `(k/n)` partial-data flags; clickable common-fragment filters with median Δ shifts; client-side single-cut Matched Molecular Pairs (`MMP & R-Groups`) table flagging Pareto-dominating swaps
- **Analog Studio** — local RDKit 2D atom-click editor (element swap, substituent attachment, undo/redo, live Pareto front shift & parent-to-analog scatter)
- **Make-ability & live pricing** — exact Ertl SA score, RAScore, SCScore, PubChem vendor counts & top supplier links, ZINC-22 catalogs (placeholder prices filtered), plus live MolPort USD quotes from the built-in price Worker, with an optional custom `spaces/price-api/` proxy or browser-direct BYOK MolPort API
- **Filtering & navigation** — SMARTS substructure search, range sliders with mini histograms, Command Palette (`⌘K` / `/`), and dark-only precision UI
- **Data in & out** — SMILES, SDF, CSV/TSV, drag-and-drop, ChEMBL target fetch (`Binding / Functional / All`), assay-data merge; export **Excel with embedded 2D structures (`.xlsx`)**, **one-slide 16:9 Pareto deck (`.png`)**, editable **SVG**, PNG, CSV, SDF (all or Pareto), JSON, Summary Report (`.md`), Reproducibility Manifest (`.json`), LZ share URL, and BibTeX
- **AI Copilot** — instant local summary/trade-off answers without a key, or bring your own key (Gemini, OpenAI, Anthropic; non-streaming JSON requests stored in localStorage only)

Tested to 2,000 molecules. Full mobile support. Workspace packages live in `packages/@paretomol/{core,cli,mcp}`. Press `?` in the app for keyboard shortcuts.

ParetoADMET v0.1 is the 22-endpoint TDC ADMET ensemble. The 81,895 five-seed test predictions are on [Hugging Face](https://huggingface.co/datasets/ilkhamfy/paretoadmet-predictions).

## Development

```bash
git clone https://github.com/IlkhamFY/paretomol.git
cd paretomol && npm install && npm run dev
```

TypeScript strict mode. `npm run build` and `npm test` must pass before committing.

## Citation
If you use ParetoMol, please cite:

> Ilkham Yabbarov and Rodrigo A. Vargas-Hernández. ParetoMol: a free web application for multi-objective Pareto analysis of molecular safety and pharmacokinetics. *Digital Discovery* **5**, 4231-4247 (2026). [doi:10.1039/d6dd00366d](https://doi.org/10.1039/d6dd00366d)

```bibtex
@article{yabbarov2026paretomol,
  author  = {Yabbarov, Ilkham and Vargas-Hern{\'a}ndez, Rodrigo A.},
  title   = {ParetoMol: a free web application for multi-objective Pareto analysis of molecular safety and pharmacokinetics},
  journal = {Digital Discovery},
  volume  = {5},
  number  = {10},
  pages   = {4231--4247},
  year    = {2026},
  doi     = {10.1039/d6dd00366d},
  url     = {https://doi.org/10.1039/d6dd00366d}
}
```

Paper: [Yabbarov & Vargas-Hernández, Digital Discovery 2026, 5, 4231-4247](https://doi.org/10.1039/d6dd00366d).

## License

ParetoMol on `main` is dual-licensed under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only) and a separate [commercial license](COMMERCIAL_LICENSE.md).

- Academic, personal, and open-source use is free under AGPL-3.0.
- A commercial / enterprise license is available for private VPC, internal corporate, proprietary SaaS, or OEM use without AGPL-3.0 source-disclosure obligations. Contact ilkhamfy@gmail.com.

The published *Digital Discovery* snapshot remains available under the MIT License at tag [`v1.0-paper-mit`](https://github.com/IlkhamFY/paretomol/tree/v1.0-paper-mit) (DOI [10.1039/d6dd00366d](https://doi.org/10.1039/d6dd00366d)).
