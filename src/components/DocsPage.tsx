import { useState, useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { BIBTEX, DOI_URL, FORMATTED_CITATION, PREPRINT_DOI, PREPRINT_URL } from '../utils/citation';
import { FDA_REFERENCE_COUNT } from '../utils/fda_reference';

interface Section {
  id: string;
  title: string;
  questions: { id: string; q: string; a: React.ReactNode }[];
}

const sections: Section[] = [
  {
    id: 'overview',
    title: 'Overview',
    questions: [
      {
        id: 'what-is',
        q: 'What is ParetoMol?',
        a: (
          <>
            <p>ParetoMol is a free, open-source web tool for multi-objective analysis of drug-like molecules. You paste SMILES (or upload a file), and the tool instantly computes molecular properties, identifies Pareto-optimal candidates, predicts ADMET profiles, and lets you explore the chemical space, all in your browser, with no server, no account, and no data leaving your machine.</p>
            <p className="mt-2">It is designed for medicinal chemists, computational chemists, and drug discovery scientists who need to quickly triage compound sets against multiple competing objectives (potency, safety, permeability, metabolic stability, etc.).</p>
          </>
        ),
      },
      {
        id: 'who-for',
        q: 'Who is it for?',
        a: (
          <ul className="list-disc pl-5 space-y-1">
            <li><strong>Medicinal chemists</strong>: evaluate and rank compound series during lead optimization</li>
            <li><strong>Computational chemists</strong>: explore Pareto fronts across many descriptors and predicted endpoints</li>
            <li><strong>Drug discovery teams</strong>: make multi-objective go/no-go decisions with visual evidence</li>
            <li><strong>Researchers</strong>: analyze published compound sets or benchmarks quickly without writing code</li>
          </ul>
        ),
      },
      {
        id: 'privacy',
        q: 'Is my data private?',
        a: <p>Descriptor calculation, drug-likeness filters, Pareto ranking, MPO scoring, MMP analysis, Analog Studio edits, and visualizations run locally in your browser via WebAssembly (RDKit.js). By default, 3D conformers and PubChem vendor counts are fetched automatically for loaded molecules; check <strong>Strict offline</strong> in the input panel to block all automatic PubChem lookups. On-demand calls occur only when you run ParetoADMET / ADMET-AI, make-ability scores, live MolPort prices, or BYOK AI Copilot queries. Asking for prices sends those structures to MolPort. The hosted site uses cookieless pageview analytics (Plausible and GoatCounter), which never receive molecules or SMILES.</p>,
      },
      {
        id: 'open-source',
        q: 'Is it open source?',
        a: <p>Yes. The full source code is available on <a href="https://github.com/IlkhamFY/paretomol" target="_blank" rel="noopener noreferrer" className="text-[var(--accent-fg)] hover:underline">GitHub</a> under the AGPL-3.0 license, with a commercial license available for proprietary deployments. Analyzing proprietary molecules on paretomol.com has zero copyleft effect on your compounds or data. Contributions, bug reports, and feature requests are welcome.</p>,
      },
      {
        id: 'free',
        q: 'Is it free to use?',
        a: <p>Yes, completely free. The app runs client-side on GitHub Pages. ADMET predictions use free ParetoADMET / ADMET-AI Hugging Face Spaces with no API key required. Live MolPort USD quotes are built in and run only when you ask for prices. Optional paid features are BYOK only (AI Copilot with Gemini, OpenAI, or Anthropic, and a custom pricing proxy or your own MolPort key).</p>,
      },
    ],
  },
  {
    id: 'loading',
    title: 'Loading molecules',
    questions: [
      {
        id: 'input-formats',
        q: 'What input formats are supported?',
        a: (
          <>
            <p>ParetoMol accepts molecules in several ways:</p>
            <ul className="list-disc pl-5 mt-2 space-y-1">
              <li><strong>SMILES (paste)</strong>: one molecule per line. Format: <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">SMILES name</code> or just <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">SMILES</code></li>
              <li><strong>CSV / TSV</strong>: must have a SMILES column (header: <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">SMILES</code>, <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">smiles</code>, or <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">Smiles</code>). Any numeric columns are imported as custom properties. Use the <strong>Paste</strong> button to paste tab-separated data directly from the clipboard (auto-detects CSV/TSV and triggers analysis immediately).</li>
              <li><strong>SDF / SD files</strong>: standard structure-data files. Properties embedded in the SDF are imported automatically.</li>
              <li><strong>ChEMBL IDs</strong>: paste one or more <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">CHEMBL123</code> identifiers; the tool fetches SMILES from ChEMBL.</li>
              <li><strong>ChEMBL target</strong>: enter a target ID (e.g. CHEMBL203 for EGFR) to fetch all active compounds (pChEMBL ≥ 5).</li>
              <li><strong>IUPAC / common names</strong>: names are resolved to SMILES via PubChem (requires internet).</li>
            </ul>
          </>
        ),
      },
      {
        id: 'smiles-names',
        q: 'What if I only have SMILES, no names?',
        a: <p>If no name is provided, molecules appear as <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">mol_1</code>, <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">mol_2</code>, etc. When <strong>Strict offline</strong> is off (default), ParetoMol can enrich names and vendor counts via PubChem; enable <strong>Strict offline</strong> in the input panel to keep all structures strictly local.</p>,
      },
      {
        id: 'custom-props',
        q: 'Can I bring in my own experimental data (IC50, Ki, selectivity)?',
        a: (
          <>
            <p>Yes. Include numeric columns in your CSV alongside SMILES: they are imported as custom properties and automatically added to the Pareto objectives panel. For example:</p>
            <pre className="mt-2 bg-[var(--surface2)] p-2 rounded text-[11px] font-mono overflow-x-auto">{`SMILES,Name,IC50_nM,selectivity
CC(=O)Oc1ccccc1C(=O)O,aspirin,45.2,12.1`}</pre>
            <p className="mt-2">You can also merge assay data into an already-loaded set using the <strong>Merge assay data</strong> button in the sidebar, useful when your SMILES and IC50 data are in separate files.</p>
          </>
        ),
      },
      {
        id: 'size-limit',
        q: 'How many molecules can I load?',
        a: <p>ParetoMol handles up to ~2,000 molecules comfortably. Beyond that, scatter plots become dense and parsing slows down (you will be warned before proceeding). For large-scale virtual screening, consider pre-filtering your dataset before loading.</p>,
      },
    ],
  },
  {
    id: 'properties',
    title: 'Molecular properties',
    questions: [
      {
        id: 'what-props',
        q: 'What properties are computed?',
        a: (
          <>
            <p>RDKit computes the following descriptors for every molecule, client-side:</p>
            <ul className="list-disc pl-5 mt-2 space-y-1">
              <li><strong>MW</strong>: molecular weight (Da)</li>
              <li><strong>LogP</strong>: Wildman-Crippen partition coefficient</li>
              <li><strong>LogS</strong>: Delaney (2004) ESOL aqueous solubility estimate (log mol/L), computed offline from RDKit descriptors</li>
              <li><strong>LogD7.4 / pH 7.4 ionization</strong>: offline SMARTS pKa rules with Henderson-Hasselbalch shift to estimate LogD7.4, dominant ionization state (neutral, cation, anion, zwitterion), and the canonical 6-parameter Pfizer CNS MPO (Wager et al. 2010)</li>
              <li><strong>HBD</strong>: hydrogen bond donors</li>
              <li><strong>HBA</strong>: hydrogen bond acceptors</li>
              <li><strong>TPSA</strong>: topological polar surface area (Å²)</li>
              <li><strong>RotBonds</strong>: rotatable bonds</li>
              <li><strong>FrCSP3</strong>: fraction of sp³ carbons</li>
              <li><strong>Rings</strong>: ring count</li>
              <li><strong>QED</strong>: Quantitative Estimate of Drug-likeness (Bickerton et al., Nature Chemistry 2012), composite score 0–1, higher is more drug-like. Computed client-side with all 116 canonical Bickerton structural alert SMARTS patterns (matching RDKit's reference <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">QED.qed()</code>).</li>
            </ul>
            <p className="mt-2">Drug-likeness filters are automatically evaluated: Lipinski Ro5, Veber, Ghose, and Lead-like rules. QED is also available as a Pareto objective (maximize it to select the most drug-like compounds).</p>
          </>
        ),
      },
      {
        id: 'pareto',
        q: 'What does "Pareto-optimal" mean?',
        a: (
          <>
            <p>A molecule is Pareto-optimal (Pareto rank 1) if no other molecule in the set is strictly better on <em>all</em> selected objectives simultaneously. Pareto-optimal molecules represent the best available trade-offs: you cannot improve one objective without sacrificing another.</p>
            <p className="mt-2">Example: if you optimize for low MW and low TPSA, a molecule on the Pareto front might have the lowest MW but slightly higher TPSA than another Pareto molecule; neither dominates the other.</p>
          </>
        ),
      },
      {
        id: 'objectives',
        q: 'How do I select Pareto objectives?',
        a: <p>Open the <strong>Decision model</strong> drawer at the top of <strong>Explore</strong> or the <strong>Properties</strong> panel in the sidebar. Check any property to include it as an objective, toggle <strong>min</strong> / <strong>max</strong>, and optionally add hard cutoffs. Pareto fronts, rankings, and plots update live (no recompute button needed). Toggle <strong>±σ</strong> to classify robust fronts, sensitive F1 compounds, and contenders under Monte Carlo noise.</p>,
      },
      {
        id: 'fda-ref',
        q: 'What is the FDA reference comparison?',
        a: <p>When you expand a molecule card, ParetoMol shows percentile ranks for MW, LogP, HBD, HBA, TPSA, and RotBonds against a curated reference set of {FDA_REFERENCE_COUNT.toLocaleString()} ChEMBL-verified approved oral small-molecule drugs (withdrawn drugs excluded, desalted and deduplicated by InChIKey). A 70th percentile means your molecule has a higher MW than 70% of approved oral drugs, useful for quickly assessing how drug-like a candidate is.</p>,
      },
    ],
  },
  {
    id: 'tabs',
    title: 'Analysis tabs',
    questions: [
      {
        id: 'tab-pareto',
        q: 'Pareto: what does this tab show?',
        a: <p>All 6 configurable scatter plots across your physicochemical, make-ability, and ADMET axes. Front 1 molecules are ringed in <strong>gold</strong> (green dots pass the active drug-likeness filter; red triangles fail). Click any point to sync with the sidebar, or open the <strong>Decision model</strong> bar for hard cutoffs, front depth (<code>F1 / 1-2 / 1-3 / All</code>), compromise rankings, and <strong>±σ</strong> uncertainty analysis.</p>,
      },
      {
        id: 'tab-admet',
        q: 'ParetoADMET: how do the predictions work?',
        a: (
          <>
            <p>The default model is <strong>ParetoADMET</strong> hybrid mode. A full fine-tune of <code className="bg-[var(--surface2)] px-1 rounded text-[11px]">nvidia/NV-KERMT-70M-v2-1</code> serves four oral endpoints (HIA, BBB, Pgp, bioavailability) from <code className="bg-[var(--surface2)] px-1 rounded text-[11px]">ilkhamfy-peppareto-api.hf.space</code>. ADMET-AI fills the other 38 endpoints until the 22-endpoint ParetoADMET Space launches. That live Space currently serves only the four oral tasks.</p>
            <p className="mt-2"><strong>ADMET-AI</strong> (Swanson et al., <em>Bioinformatics</em> 2024) remains available as a Chemprop D-MPNN option (graph neural network models trained on TDC benchmark datasets).</p>
            <p className="mt-2">The ADMET-AI models run on a <strong>self-hosted FastAPI service deployed on HuggingFace Spaces</strong> (<code className="bg-[var(--surface2)] px-1 rounded text-[11px]">ilkhamfy-admet-ai-api.hf.space</code>). Your SMILES are sent to these endpoints; no data is stored. On first use a Space may need ~30 seconds to cold-start.</p>
            <p className="mt-2"><strong>41 TDC endpoints</strong> are covered across 5 ADMET categories:</p>
            <ul className="list-disc pl-5 mt-2 space-y-0.5 text-[12px]">
              <li><strong>Absorption</strong>: Caco-2, HIA, Pgp inhibitor, bioavailability, aqueous solubility, lipophilicity, PAMPA, hydration ΔG</li>
              <li><strong>Distribution</strong>: BBB penetration, plasma protein binding (PPBR), volume of distribution (VDss)</li>
              <li><strong>Metabolism</strong>: CYP1A2/2C9/2C19/2D6/3A4 inhibition and substrate classification</li>
              <li><strong>Excretion</strong>: half-life, hepatocyte clearance, microsome clearance</li>
              <li><strong>Toxicity</strong>: hERG, DILI, Ames, LD50, ClinTox, carcinogenicity, skin sensitization, full Tox21 nuclear receptor panel (12 endpoints)</li>
            </ul>
            <p className="mt-2">Classification endpoints output <strong>predicted probability (0–1)</strong>; regression endpoints output the raw value in the given unit. Color-coding: green = safe direction, amber = borderline, red = concern.</p>
            <p className="mt-2">After prediction, all 41 values are available as Pareto objectives, filter ranges, and Scoring weights throughout the app.</p>
            <p className="mt-2">The model menu offers <strong>ParetoADMET (default)</strong> hybrid mode, <strong>ParetoADMET (4 oral)</strong>, and <strong>ADMET-AI</strong>. Endpoint overrides in localStorage still apply to each Space independently. Classification scores are probabilities in [0, 1].</p>
          </>
        ),
      },
      {
        id: 'tab-egg',
        q: 'BOILED-Egg: what is this?',
        a: (
          <>
            <p>The BOILED-Egg plot (Brain Or IntestinaL EstimateD, Daina & Zoete 2016) visualizes predicted passive permeability on a 2D plot of <strong>TPSA (x-axis)</strong> vs <strong>WLogP (y-axis)</strong>.</p>
            <ul className="list-disc pl-5 mt-2 space-y-1">
              <li><strong>Yolk (yellow)</strong>: predicted to cross the blood-brain barrier (CNS-penetrant)</li>
              <li><strong>White (outer ellipse)</strong>: predicted to be absorbed via the gastrointestinal tract (HIA), but not CNS-penetrant</li>
              <li><strong>Outside</strong>: predicted to have poor passive permeability</li>
            </ul>
            <p className="mt-2">The two ellipses are derived from discriminant analysis of 1,000+ known CNS/non-CNS and absorbed/non-absorbed compounds. The boundaries are fixed reference regions, not computed per session.</p>
          </>
        ),
      },
      {
        id: 'tab-scaffold',
        q: 'Scaffolds: how are scaffolds grouped?',
        a: <p>The Scaffolds tab uses Bemis-Murcko scaffold decomposition (via RDKit) to group your molecules by core scaffold. Each scaffold shows the member count, average properties, and the fraction of Pareto-optimal members. Useful for quickly identifying which chemotypes dominate your Pareto front.</p>,
      },
      {
        id: 'tab-chemspace',
        q: 'Chem Space: what is the dimensionality reduction?',
        a: <p>The Chem Space tab embeds molecules into 2D using <strong>Morgan fingerprints (radius 2, 2048 bits)</strong> as input to UMAP, PCA, or t-SNE. All three projections run deterministically in the browser (umap-js, variance-scaled dual PCA, and a custom exact t-SNE implementation). Points are colored by Pareto rank, property value, or drug-likeness. Scroll to zoom, drag to pan.</p>,
      },
      {
        id: 'tab-mpo',
        q: 'MPO: what is multi-parameter optimization scoring?',
        a: (
          <>
            <p>The MPO tab computes a composite desirability score using a <strong>geometric mean of per-property desirability functions</strong> (each 0–1). Four built-in profiles are provided:</p>
            <ul className="list-disc pl-5 mt-2 space-y-1">
              <li><strong>Oral Drug</strong>: Lipinski Ro5-aligned (MW ≤ 500, LogP ≤ 5, HBD ≤ 5, HBA ≤ 10)</li>
              <li><strong>CNS Drug</strong>: favors brain-penetrant molecules (MW ≤ 400, LogP 1–4, TPSA ≤ 90)</li>
              <li><strong>Lead-like</strong>: optimization headroom (MW ≤ 350, LogP ≤ 3.5)</li>
              <li><strong>Custom</strong>: manually edit ideal and acceptable desirability ranges for each property</li>
            </ul>
            <p className="mt-2">The final score is the geometric mean across all weighted desirabilities; a single zero-desirability property can significantly drag down the overall score. Higher is better; 1.0 is ideal.</p>
          </>
        ),
      },
      {
        id: 'tab-cliffs',
        q: 'Activity Cliffs: what does this show?',
        a: <p>Activity Cliffs identifies pairs of structurally similar molecules (default Tanimoto ≥ 0.3, adjustable via slider) that have large differences in a selected property (e.g. LogP, TPSA, or any custom property). These pairs represent SAR leverage points (small structural changes with large property consequences). Pairs are visualized as a network: nodes are molecules, edges connect similar pairs, edge thickness encodes the property difference.</p>,
      },
      {
        id: 'tab-compare',
        q: 'Compare: how do I compare two molecules?',
        a: <p>Click the <strong>Compare</strong> icon on any two molecule cards in the sidebar, then open <strong>Explore → Compare</strong>. The view shows both molecules side by side with 2D structures, normalized property deltas, ADMET predictions, and drug-likeness filters.</p>,
      },
      {
        id: 'tab-similarity',
        q: 'Similarity Matrix: what does it show?',
        a: <p>A heatmap of pairwise Tanimoto similarity (Morgan fingerprints) between all loaded molecules. High values (orange/red) indicate structurally similar pairs. Useful for identifying redundant compounds or clusters before selecting a diverse screening set.</p>,
      },
      {
        id: 'tab-scoring',
        q: 'Scoring: can I define my own scoring function?',
        a: <p>The Scoring tab computes a <strong>weighted Chebyshev distance</strong> to the best (utopia) value across MW, LogP, HBD, HBA, TPSA, and RotBonds (plus optional ADMET safety endpoints on a fixed [0, 1] scale) using one of four profiles (Balanced, CNS, Oral, Custom). Lower scores are better: a score of 0 means the molecule achieves the best value on every weighted property.</p>,
      },
      {
        id: 'tab-radar',
        q: 'Radar: what does the radar chart show?',
        a: <p>A radar chart overlaying normalized MW, LogP, HBD, HBA, TPSA, and RotBonds for each selected molecule. Useful for quickly visualizing how a molecule's property profile compares to Lipinski / Veber space visually. Select up to 5 molecules for comparison.</p>,
      },
      {
        id: 'tab-parallel',
        q: 'Parallel coordinates: how do I use it?',
        a: <p>The Parallel Coordinates view plots every molecule as a line across all property axes simultaneously. Pareto-optimal molecules are highlighted. Brush any axis to filter molecules to a specific range, useful for finding molecules that satisfy multiple hard constraints at once.</p>,
      },
      {
        id: 'tab-statistics',
        q: 'Statistics: what summary data is shown?',
        a: <p>Histograms, box plots, and correlation heatmaps across all properties. Quickly see the distribution of your dataset (e.g. is your compound set biased toward high MW?). The correlation heatmap shows which properties co-vary, useful for understanding redundancy in your objectives.</p>,
      },
    ],
  },
  {
    id: 'makeability',
    title: 'Make-ability & cost',
    questions: [
      {
        id: 'make-overview',
        q: 'Make-ability: what does this tab show?',
        a: (
          <>
            <p>The Make-ability tab answers one question for each compound: <em>can I make or buy this, and how easily?</em> Every molecule is ranked by synthetic difficulty (1 easy – 10 hard) and given a make-vs-buy call once commercial availability is known:</p>
            <ul className="list-disc pl-5 mt-2 space-y-1">
              <li><strong>buy</strong>: commercial vendors found; purchase rather than synthesize</li>
              <li><strong>make</strong>: no vendors found, but tractable to synthesize</li>
              <li><strong>hard to source</strong>: no vendors and high predicted synthetic difficulty</li>
            </ul>
            <p className="mt-2">By default the tab shows the instant client-side estimate (labelled <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">est.</code>). Use <strong>Compute SA / RA / SC</strong> in the tab header to replace it with exact, literature-validated synthesizability scores, and <strong>Check buyability</strong> / <strong>Check availability</strong> in the sidebar to add commercial sourcing.</p>
          </>
        ),
      },
      {
        id: 'make-scores',
        q: 'What are the SA score, RAScore, and SCScore?',
        a: (
          <>
            <p>Three complementary, literature-validated synthesizability scores, computed on demand by a free micro-service (no API key). Click <strong>Compute SA / RA / SC</strong> in the Make-ability tab header; each is added as a Pareto objective:</p>
            <ul className="list-disc pl-5 mt-2 space-y-1">
              <li><strong>SA score</strong>: Ertl &amp; Schuffenhauer synthetic accessibility (J. Cheminform. 2009). 1 = readily synthesizable, 10 = difficult. The exact RDKit reference implementation; it replaces the instant estimate in place.</li>
              <li><strong>RAScore</strong>: retrosynthetic accessibility (Thakkar et al., Chem. Sci. 2021). The probability (0 hard – 1 easy) that AiZynthFinder can find a synthesis route.</li>
              <li><strong>SCScore</strong>: synthetic complexity (Coley et al., J. Chem. Inf. Model. 2018). 1 simple – 5 complex, learned from a large reaction corpus.</li>
            </ul>
            <p className="mt-2">All three run server-side because they need unfolded fragment counts (SA) or pretrained models (RA, SC) that exceed what the in-browser fingerprint API exposes. Only SMILES are sent to the endpoint; nothing is stored.</p>
          </>
        ),
      },
      {
        id: 'make-estimate',
        q: 'How is the instant make-ability estimate computed?',
        a: (
          <>
            <p>A transparent, descriptor-based proxy computed instantly client-side from structural drivers chemists recognize (no network needed). A linear penalty is accumulated and mapped onto a saturating 1–10 scale:</p>
            <pre className="mt-2 bg-[var(--surface2)] p-3 rounded text-[11px] font-mono overflow-x-auto whitespace-pre-wrap">{`raw = 1
    + 0.90 · stereocentres
    + 1.30 · (spiro + bridgehead atoms)
    + 0.40 · non-aromatic rings
    + 0.10 · max(0, heavy atoms − 28)
    + 1.20 · fraction sp³ carbons

score = 1 + 9 · (1 − exp(−(raw − 1) / 6.6))   → clamped to 1–10`}</pre>
            <p className="mt-2">Lower is easier to make. It is a triage estimate, not a retrosynthetic route; run <strong>Compute SA / RA / SC</strong> for the exact Ertl SA score. The dominant contributing factors are listed beneath each molecule (e.g. <em>“3 stereocentres · large size”</em>).</p>
          </>
        ),
      },
      {
        id: 'make-buyability',
        q: 'How do I check whether a compound is purchasable?',
        a: (
          <>
            <p>Open the <strong>Make-ability</strong> tab (under <strong>ParetoADMET</strong>) for sourcing tools:</p>
            <ul className="list-disc pl-5 mt-2 space-y-1">
              <li><strong>Check buyability (PubChem)</strong>: commercial vendor counts per molecule; adds <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">Vendors</code> as a Pareto axis. Vendor links open supplier pages directly.</li>
              <li><strong>Check ZINC</strong>: ZINC-22 catalog availability (in-stock and make-on-demand). Nominal ZINC placeholder prices are filtered out so fake prices are never shown.</li>
              <li><strong>Fetch live $</strong>: built-in MolPort USD pack quotes, with no setup. Structures are sent to MolPort only when you ask. Optional: connect a deployed <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">spaces/price-api</code> proxy or enter a browser-direct BYOK MolPort API key.</li>
            </ul>
          </>
        ),
      },
      {
        id: 'target-3d',
        q: 'How does ParetoProtein (3D binding pocket & co-folding bridge) work?',
        a: (
          <>
            <p>Open the <strong>ParetoProtein</strong> tab to inspect protein-ligand binding pockets in 3D via 3Dmol.js. Load a structure by 4-character RCSB PDB ID (for example <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">1M17</code> or <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">4ZAU</code>), UniProt accession (AlphaFold DB, for example <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">P00533</code>), or drop a local <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">.pdb</code> / <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">.cif</code> file. Under Strict offline mode, remote RCSB and AlphaFold DB fetches are blocked while local files remain fully supported.</p>
            <ul className="list-disc pl-5 mt-2 space-y-1">
              <li><strong>Contacts, 2D PoseView &amp; PoseBusters</strong>: detects covalent bonds (e.g. Cys797), H-bonds, salt bridges, water bridges, halogen bonds, π-stacking, cation-π interactions, hydrophobic contacts, and steric clashes in the browser, paired with an RDKit 2D PoseView diagram, Mini-HYDE per-atom coronas, a 6-check PoseBusters plausibility audit (with LE/LLE), Empty Space grow vectors linked straight to Analog Studio, lipophilicity/electrostatic surfaces, click-to-measure distances, and PyMOL <code className="bg-[var(--surface2)] px-1 rounded text-[12px]">.pml</code> export.</li>
              <li><strong>Apo Pocket Finder</strong>: on AlphaFold or ligand-free crystal structures, detects up to 5 candidate binding cavities with volume, enclosure, pLDDT-weighted druggability D-score, and one-click handoff to docking or Boltz-2 pocket constraints.</li>
              <li><strong>Dock &amp; ProLIF IFP</strong>: runs local client-side multi-pose docking using the AutoDock Vina empirical scoring function (<code className="bg-[var(--surface2)] px-1 rounded text-[12px]">kcal/mol</code>) alongside fast principal-axis overlays and batch ProLIF series interaction fingerprint heatmaps.</li>
              <li><strong>Selectivity Compare &amp; Co-Fold Bridge</strong>: aligns a second receptor via sequence-offset-aware Kabsch/Horn superposition (Pocket Cα RMSD, residue mutation diff, gained/lost contacts), exports Boltz-2 YAML, AlphaFold 3 JSON, or Boltz API JSON, renders uploaded PAE heatmaps, and supports an optional BYO Boltz-2 endpoint (blocked in Strict offline mode).</li>
            </ul>
          </>
        ),
      },
    ],
  },
  {
    id: 'export',
    title: 'Exporting results',
    questions: [
      {
        id: 'export-formats',
        q: 'What can I export?',
        a: (
          <ul className="list-disc pl-5 space-y-1">
            <li><strong>Excel with structures (.xlsx)</strong>: spreadsheet with embedded 2D PNG depictions, MPO scores, and all properties</li>
            <li><strong>One-slide Pareto deck (.png)</strong>: 1920x1080 widescreen summary slide ready for slides or Slack</li>
            <li><strong>SVG / PNG</strong> (contextual toolbar buttons): export editable vector SVG or PNG of the active view</li>
            <li><strong>CSV</strong>: all molecules with computed properties, ADMET predictions, Pareto rank, and filter results</li>
            <li><strong>SDF</strong>: structure-data file with properties embedded (all molecules or Pareto-optimal only)</li>
            <li><strong>JSON / Summary Report (MD) / Manifest</strong>: machine-readable dataset, narrative summary, and reproducibility manifest</li>
          </ul>
        ),
      },
      {
        id: 'shortlist',
        q: 'What is the shortlist?',
        a: <p>Click the star (☆) icon on any molecule card to add it to your shortlist. Expand the shortlist chip in the toolbar above the workspace tabs to review rationale or export your focused shortlist as CSV.</p>,
      },
    ],
  },
  {
    id: 'keyboard',
    title: 'Keyboard shortcuts',
    questions: [
      {
        id: 'shortcuts-list',
        q: 'What keyboard shortcuts are available?',
        a: (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px] border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-10)]">
                  <th className="text-left py-1.5 pr-4 text-[var(--text2)] font-medium">Key</th>
                  <th className="text-left py-1.5 text-[var(--text2)] font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-5)]">
                {[
                  ['↑ / ↓', 'Navigate molecules up / down'],
                  ['← / →', 'Same as ↑ / ↓'],
                  ['1–9', 'Switch to tab 1–9'],
                  ['0', 'Switch to last tab'],
                  ['[ / ]', 'Previous / next tab'],
                  ['s', 'Focus substructure search input'],
                  ['f', 'Toggle FDA reference overlay'],
                  ['r', 'Reset (clear all molecules)'],
                  ['⌘K / Ctrl+K / /', 'Open command palette'],
                  ['c', 'Open AI Copilot'],
                  ['Escape', 'Close panel / clear filter / deselect'],
                  ['?', 'Show / hide keyboard shortcuts'],
                ].map(([key, desc]) => (
                  <tr key={key}>
                    <td className="py-1.5 pr-4">
                      <kbd className="px-1.5 py-0.5 bg-[var(--surface2)] border border-[var(--border-10)] rounded text-[11px] font-mono">{key}</kbd>
                    </td>
                    <td className="py-1.5 text-[var(--text2)]">{desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ),
      },
    ],
  },
  {
    id: 'technical',
    title: 'Technical details',
    questions: [
      {
        id: 'how-works',
        q: 'How does client-side chemistry work?',
        a: <p>ParetoMol uses <strong>RDKit.js</strong> (a WebAssembly build of the RDKit cheminformatics library) to compute all molecular descriptors, generate 2D depictions, perform substructure searches, and compute fingerprints entirely in the browser. No chemistry is computed on any server.</p>,
      },
      {
        id: 'browser-support',
        q: 'Which browsers are supported?',
        a: <p>All modern browsers with WebAssembly support: Chrome 90+, Firefox 88+, Safari 15+, Edge 90+. For best performance, Chrome or Edge on desktop is recommended. Mobile browsers work but the experience is optimized for desktop screens.</p>,
      },
      {
        id: 'admet-models',
        q: 'How accurate are the ADMET predictions?',
        a: (
          <>
            <p>Predictions use the <strong>ADMET-AI</strong> Chemprop D-MPNN models (Swanson et al., <em>Bioinformatics</em> 2024), which are <strong>ranked #1 on the Therapeutics Data Commons (TDC) ADMET benchmark</strong> at time of publication. Each model is trained on a specific TDC dataset (e.g. hERG on the hERG dataset, ClinTox on the ClinTox dataset).</p>
            <p className="mt-2">Accuracy varies by endpoint. Well-studied endpoints (hERG, Caco-2, AMES) have strong models; less common endpoints (some Tox21 panels) are noisier. Always check the applicability domain warning shown on each molecule: predictions outside the training distribution are flagged.</p>
            <p className="mt-2">These are <strong>computational predictions, not experimental measurements</strong>. For regulatory submissions or publication-grade data, validate experimentally.</p>
          </>
        ),
      },
      {
        id: 'cite',
        q: 'How do I cite ParetoMol?',
        a: (
          <>
            <p>ParetoMol is published in <em>Digital Discovery</em>. Please cite:</p>
            <pre className="mt-2 bg-[var(--surface2)] p-3 rounded text-[11px] font-mono overflow-x-auto whitespace-pre-wrap">{FORMATTED_CITATION}</pre>
            <p className="mt-2">
              DOI:{' '}
              <a href={DOI_URL} target="_blank" rel="noreferrer" className="text-[var(--accent-fg)] underline underline-offset-2">
                10.1039/d6dd00366d
              </a>
            </p>
            <pre className="mt-2 bg-[var(--surface2)] p-3 rounded text-[11px] font-mono overflow-x-auto whitespace-pre-wrap">{BIBTEX.trim()}</pre>
            <p className="mt-2">
              The earlier preprint is at{' '}
              <a href={PREPRINT_URL} target="_blank" rel="noreferrer" className="text-[var(--accent-fg)] underline underline-offset-2">
                doi:{PREPRINT_DOI}
              </a>
              ; cite the journal article where possible. Use <strong>Cite</strong> in the header <strong>More (…)</strong> menu to copy BibTeX.
            </p>
          </>
        ),
      },
      {
        id: 'copilot',
        q: 'What is the AI Copilot and how is it different from ADMET predictions?',
        a: (
          <>
            <p>These are two separate systems:</p>
            <ul className="list-disc pl-5 mt-2 space-y-1">
              <li><strong>ADMET predictions</strong>: Chemprop D-MPNN models (ADMET-AI, HuggingFace Space). No API key required. Structured numerical predictions on 41 validated endpoints.</li>
              <li><strong>AI Copilot</strong>: conversational LLM assistant (Gemini, OpenAI, or Anthropic). Requires your own API key stored in your browser. Used for interpretation, hypothesis generation, and natural-language questions about your dataset.</li>
            </ul>
            <p className="mt-2">The Copilot is aware of your loaded molecules and their computed properties. Without a key, it answers common summary and trade-off questions locally. Open it with the <strong>AI</strong> button in the top header bar or press <kbd className="bg-[var(--surface2)] px-1 rounded text-[11px] font-mono">c</kbd>.</p>
          </>
        ),
      },
      {
        id: 'contribute',
        q: 'How can I contribute or report a bug?',
        a: <p>Open an issue or pull request on <a href="https://github.com/IlkhamFY/paretomol" target="_blank" rel="noopener noreferrer" className="text-[var(--accent-fg)] hover:underline">GitHub</a>. Feature requests, bug reports, and documentation improvements are all welcome. If you use ParetoMol in your research and want to collaborate, reach out at <a href="mailto:ilkhamfy@gmail.com" className="text-[var(--accent-fg)] hover:underline">ilkhamfy@gmail.com</a>.</p>,
      },
    ],
  },
];

interface DocsPageProps {
  onClose: () => void;
}

export default function DocsPage({ onClose }: DocsPageProps) {
  const [activeSection, setActiveSection] = useState('overview');
  const [activeQ, setActiveQ] = useState<string | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Scroll spy
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const handler = () => {
      const scrollTop = el.scrollTop;
      for (const section of sections) {
        const sectionEl = document.getElementById(`section-${section.id}`);
        if (!sectionEl) continue;
        if (sectionEl.offsetTop - 120 <= scrollTop) {
          setActiveSection(section.id);
        }
      }
    };
    el.addEventListener('scroll', handler);
    return () => el.removeEventListener('scroll', handler);
  }, []);

  const scrollTo = (sectionId: string, qId?: string) => {
    const id = qId ? `q-${qId}` : `section-${sectionId}`;
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    setActiveSection(sectionId);
    if (qId) setActiveQ(qId);
  };

  return (
    <div className="fixed inset-0 z-[100] bg-[var(--bg)] flex flex-col">
      {/* Top bar */}
      <div className="h-12 flex items-center justify-between px-4 md:px-6 border-b border-[var(--border-5)] shrink-0">
        <button type="button" onClick={onClose} className="text-[var(--text-heading)] font-semibold text-[15px] hover:opacity-80 transition-opacity">
          <span className="bg-gradient-to-r from-[var(--accent)] to-[var(--accent-fg)] bg-clip-text text-transparent">Pareto</span><span className="text-[var(--logo-mol)]">Mol</span> <span className="font-normal text-[var(--text2)]">/ Docs</span>
        </button>
        <button type="button" onClick={onClose} title="Close (Esc)" className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors shrink-0" aria-label="Close docs">
          <X size={16} />
        </button>
      </div>

      <div className="flex flex-1 min-h-0">
        {/* Sidebar TOC */}
        <nav className="hidden md:flex flex-col w-56 shrink-0 border-r border-[var(--border-5)] overflow-y-auto py-6 px-3 custom-scrollbar">
          {sections.map((section) => (
            <div key={section.id} className="mb-4">
              <button
                onClick={() => scrollTo(section.id)}
                className={`w-full text-left px-3 py-1.5 text-[12px] font-semibold rounded transition-colors ${
                  activeSection === section.id
                    ? 'bg-accent/10 text-[var(--accent-fg)]'
                    : 'text-[var(--text)] hover:text-[var(--text-heading)]'
                }`}
              >
                {section.title}
              </button>
              {activeSection === section.id && (
                <div className="mt-1 pl-2">
                  {section.questions.map((q) => (
                    <button
                      key={q.id}
                      onClick={() => scrollTo(section.id, q.id)}
                      className={`w-full text-left px-2 py-1 text-[11px] rounded transition-colors leading-snug ${
                        activeQ === q.id
                          ? 'text-[var(--accent-fg)]'
                          : 'text-[var(--text2)] hover:text-[var(--text)]'
                      }`}
                    >
                      {q.q}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </nav>

        {/* Main content */}
        <div
          ref={contentRef}
          className="flex-1 overflow-y-auto custom-scrollbar"
        >
          <div className="max-w-2xl mx-auto px-6 md:px-10 py-10">
            {sections.map((section) => (
              <div key={section.id} id={`section-${section.id}`} className="mb-14">
                <h2 className="text-[22px] font-semibold text-[var(--text-heading)] mb-6 pb-3 border-b border-[var(--border-10)]">
                  {section.title}
                </h2>
                {section.questions.map((q) => (
                  <div key={q.id} id={`q-${q.id}`} className="mb-8">
                    <h3 className="text-[15px] font-semibold text-[var(--text-heading)] mb-2">
                      {q.q}
                    </h3>
                    <div className="text-[13px] text-[var(--text2)] leading-relaxed space-y-1">
                      {q.a}
                    </div>
                  </div>
                ))}
              </div>
            ))}

            {/* Footer */}
            <div className="border-t border-[var(--border-5)] pt-8 mt-4 text-[12px] text-text2/50 text-center space-x-2">
              <span>ParetoMol</span>
              <span>·</span>
              <a href="https://github.com/IlkhamFY/paretomol" target="_blank" rel="noopener noreferrer" className="hover:text-[var(--text2)] transition-colors">GitHub</a>
              <span>·</span>
              <a href="https://ilkham.com" target="_blank" rel="noopener noreferrer" className="hover:text-[var(--text2)] transition-colors">ilkham.com</a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
