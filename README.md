<p align="center">
  <img src=".github/logo-light.svg#gh-light-mode-only" alt="ParetoMol" height="68">
  <img src=".github/logo-dark.svg#gh-dark-mode-only" alt="ParetoMol" height="68">
</p>

<p align="center"><strong>Multi-objective Pareto analysis of drug-like molecules. Entirely in your browser.</strong></p>

<p align="center"><a href="https://paretomol.com"><img src="https://img.shields.io/badge/Live-paretomol.com-798F81?style=flat-square" alt="Live"></a>&nbsp;&nbsp;<a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-7E9A89?style=flat-square" alt="MIT"></a></p>

---

Paste SMILES, upload SDF/CSV, or fetch from ChEMBL. ParetoMol computes physicochemical properties, identifies the Pareto-optimal subset across your chosen objectives, and provides 15 interactive views — Pareto fronts, BOILED-Egg, radar, MPO, scoring, make-ability, chemical space, parallel coordinates, activity cliffs, scaffolds, similarity, statistics, and more. Optionally predict 41 ADMET endpoints (Chemprop D-MPNN) and fold them back into the Pareto analysis: **load → analyze → predict → re-Pareto → filter → export**.

All computation runs client-side via [RDKit.js](https://github.com/rdkit/rdkit-js) WebAssembly. No backend, no accounts, no tracking — your molecules never leave the browser.

## Features

- **Pareto analysis** — non-dominated sorting over any property set; add/remove objectives, toggle min/max, instant updates
- **ADMET** — 41 endpoints via a free Hugging Face Space (no API key), one-click personal Space deploy, or self-hosted local server. An optional KERMT backend accepts a fine-tuned Space URL you supply; the public NVIDIA checkpoint is a backbone only and is not used to invent scores. `training/kermt-admet` fine-tunes oral-profile heads, and `spaces/kermt-api` serves that checkpoint on CPU once it is mounted. PAINS / Brenk / NIH structural alerts included
- **Filtering** — SMARTS substructure search and property range sliders with mini histograms, applied across all views
- **Data in** — SMILES, SDF, CSV/TSV, clipboard paste, drag-and-drop, ChEMBL target fetch, assay-data merge by SMILES or name
- **Data out** — CSV, JSON, SDF (all or Pareto subset), per-tab PNG, LZ-compressed share URL, BibTeX
- **AI Copilot** — bring your own key (Gemini, OpenAI, Anthropic); context-aware streaming chat, keys stored in localStorage only

Tested to 2,000 molecules. ~100 KB gzipped initial bundle. Full mobile support. Press `?` in the app for keyboard shortcuts.

ParetoADMET v0.1 is the 22-endpoint TDC ADMET ensemble in [`paretoadmet/`](paretoadmet/). Training code, Slurm templates, and five-seed test predictions live there; the 81,895 test predictions are also on [Hugging Face](https://huggingface.co/datasets/ilkhamfy/paretoadmet-predictions).

## Development

```bash
git clone https://github.com/IlkhamFY/paretomol.git
cd paretomol && npm install && npm run dev
```

TypeScript strict mode. `npm run build` must pass before committing.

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

Paper: [Yabbarov & Vargas-Hernández, Digital Discovery 2026, 5, 4231–4247](https://doi.org/10.1039/d6dd00366d).
