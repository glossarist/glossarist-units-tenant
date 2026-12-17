# glossarist-units-tenant

UnitsDB as a glossarist-style dataset tenant: SI units and ISQ quantities
rebuilt into the concept-browser register shape that
`glossarist-server` (`scripts/ingest.mjs`, vocab.oimlsmart.org) ingests,
giving the platform its quantities/units item classes for the JSI
demonstration.

Two registers are produced into `dist/data/`:

| register        | source (unitsdb)  | contents                                                                                                     | typing (rdf:type)                                      |
| --------------- | ----------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `si-units`      | `units.yaml`      | 148 units: SI base (21), SI derived with special names (22), other SI derived (65), non-SI accepted (35+5 NIST) | `skos:Concept`, `gloss:Concept`, **`gloss:Unit`**, **`qudt:Unit`**       |
| `si-quantities` | `quantities.yaml` | 202 quantities: base (9) + derived (193), linked to units by 307 `hasUnit` edges                              | `skos:Concept`, `gloss:Concept`, **`gloss:QuantityKind`**, **`qudt:QuantityKind`** |

A unit is included when unitsdb tags it with any of the systems listed in
`datasets/si-units/config.json`; unitsdb's `non-SI_not_acceptable` units
(259) are excluded. All 202 quantities are published; the `base` group is
unitsdb's own base list, which contains the 7 canonical ISQ base
quantities plus `distance` and `monetary_value` (see Honest gaps).

## Layout

```
site-config.yml              # tenant metadata (mirrors the oimlsmart/vocab site-config shape)
datasets/si-units/config.json        # inclusion filter (unit systems)
datasets/si-quantities/config.json   # inclusion filter (quantity types)
scripts/build.mjs            # regenerates dist/ from a unitsdb checkout
dist/data/<register>/        # generated — ingest-compatible output (gitignored)
```

`dist/data/<register>/` contains, in the glossarist-server ingest shape:

- `manifest.json` — title, uriBase, languages, conceptCount, languageStats, sections, bulkFormats, plus `sourceRepo` + `sourceCommit` (see Provenance)
- `chunks/index-NNNN.json` — `{registerId, chunkIndex, concepts: [{id, designations: {eng, fra}, groups, status}]}`
- `concepts/<id>.json` — per-concept JSON-LD entry (see Typing below)
- `index.json`, `index-meta.json` — chunk index with sha256-12 hashes
- `edges.json` (si-quantities only) — `{registerId, edgeCount, edges: [{source, target, type: "hasUnit", label, primaryQuantity, register}]}` with full concept URIs as source/target
- `bibliography.json` — the five upstream sources
- `<register>.jsonld` — aggregate JSON-LD (`@graph` with a `skos:ConceptScheme` node plus all concepts)
- `<register>.csv` — termid/uri/status/section/language/term/alt_terms/.../sources

## Build

Requires Node 22+. The `yaml` package is the only dependency.

```sh
npm install
node scripts/build.mjs                    # UNITSDB_DIR defaults to ~/src/unitsml/unitsdb
UNITSDB_DIR=/path/to/unitsdb node scripts/build.mjs
```

The build reads the unitsdb checkout **read-only** and records its current
commit hash into every manifest (`sourceCommit`) and into the build log.

Then dry-run the server ingest (no writes):

```sh
node ~/src/glossarist/glossarist-server/scripts/ingest.mjs \
  --data ~/src/glossarist/glossarist-units-tenant/dist/data
```

Last verified output (unitsdb `035665f8f87633c921e9a262478910d28fe85e37`):

```
DRY RUN (pass --push to write)
registers found: si-quantities, si-units
rows: 350 concepts, 481 designations, 733 sources, statements: 1740
r2 objects: 15
dry run complete
```

350 concepts = 148 units + 202 quantities. 481 designations = 148 + 53 fr
(units) + 202 + 78 fr (quantities). 733 source rows = per-localization
concept sources (unitsdb references, mirrored per language as the ingest
expects) + 5 bibliography entries per register. The 307 `hasUnit` edges
land in the D1 `relations` table.

## Provenance

- Source checkout: `~/src/unitsml/unitsdb` (https://github.com/unitsml/unitsdb),
  upstream schema_version 2.2.0.
- Commit this `dist/` was built from: **`035665f8f87633c921e9a262478910d28fe85e37`**
  ("Fix the root unit definitions of the US hundredweight and the kilopond",
  2026-11-11). The current hash is embedded in each `manifest.json`
  `sourceCommit` at build time; `manifest.sourceRepo` points at the upstream repo.
- Upstream data provenance per unitsdb's README: BIPM SI Brochure, NIST SP 811,
  ISO 80000 series, and (in some cases) Cardarelli's *Encyclopaedia of
  Scientific Units, Weights and Measures*. French designations come from BIPM
  (SI Digital Framework).
- No unitsdb, isq-smart, or glossarist-server file is modified; the build
  only reads the unitsdb checkout.

## License notes (verbatim from unitsdb)

unitsdb's `LICENSE.md` ("Licenses & Copyright") covers the repository under
two licenses. What it says about reuse/redistribution, verbatim:

> CalConnect MIT License
> ----------------------
>
> Copyright 2020-2025, CalConnect
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of
> this software and associated documentation files (the “Software”), to deal in
> the Software without restriction, including without limitation the rights to
> use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
> the Software, and to permit persons to whom the Software is furnished to do so,
> subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
> FOR A PARTICULAR PURPOSE, NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
> COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
> IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
> CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

> NIST Public Domain Notice (SPDX: NIST-PD)
> -----------------------------------------
>
> This software was developed by employees of the National Institute of Standards
> and Technology (NIST), and others.
>
> This software has been contributed to the public domain.
>
> Pursuant to title 15 Untied States Code Section 105, works of NIST employees are
> not subject to copyright protection in the United States and are considered to
> be in the public domain.
>
> As a result, a formal license is not needed to use this software.
>
> This software is provided "AS IS."
>
> NIST MAKES NO WARRANTY OF ANY KIND, EXPRESS, IMPLIED OR STATUTORY, INCLUDING,
> WITHOUT LIMITATION, THE IMPLIED WARRANTY OF MERCHANTABILITY, FITNESS FOR A
> PARTICULAR PURPOSE, NON-INFRINGEMENT AND DATA ACCURACY.
>
> NIST does not warrant or make any representations regarding the use of the
> software or the results thereof, including but not limited to the correctness,
> accuracy, reliability or usefulness of this software.

Redistribution consequence for this tenant: the data can be published
freely (NIST-PD portion) and the CalConnect MIT portion requires retaining
the copyright notice and permission notice in copies or substantial
portions — the upstream `LICENSE.md` terms must accompany any
redistribution of the built datasets. There is no separate "EULA"; these
two notices are the entirety of unitsdb's licensing.

## Typing choices

Each per-concept JSON-LD entry (and the aggregate `<register>.jsonld`) uses
a self-contained inline `@context` (gloss, skos, skosxl, dcterms, rdf, rdfs,
xsd, qudt) so SPARQL sees the classes without depending on any remote
context document. Every concept carries:

- `rdf:type` **`skos:Concept`** plus **`gloss:Concept`** (glossarist model)
  and the item classes: **`gloss:Unit`** (`https://www.glossarist.org/ontologies/Unit`,
  concept-model#104 `ontologies/units.ttl` — canonical term IRIs per
  `ontologies/prefixes.ttl`) plus **`http://qudt.org/schema/qudt/Unit`** for units,
  and **`gloss:QuantityKind`** (`https://www.glossarist.org/ontologies/QuantityKind`)
  plus **`http://qudt.org/schema/qudt/QuantityKind`** for quantities. The typing is
  cumulative, never a switch: `skos:Concept` carries the aggregates' SKOS layer,
  the `gloss:` classes are the #104 model classes (the units module declares them
  `rdfs:subClassOf skos:Concept`), and QUDT stays for external alignment — QUDT was
  chosen over OM because unitsdb already ships QUDT vocabulary references for
  273 unit references and 168 quantity references plus QUDT dimension-vector
  URIs, making the mapping exact rather than inferred; OM (ontomlm / units
  of measure ontology) is not referenced by unitsdb, so any OM typing would
  have been invented, not recorded. The license gate for the unitsdb-derived
  data is closed (owner determination on concept-model#104, 2026-12-01:
  "unitsdb is ours — can proceed").
- `skos:prefLabel` (and `skos:altLabel` where unitsdb lists further names,
  e.g. "metre"/"meter", "time"/"duration") with `eng`/`fra` language tags —
  the 3-letter tags the canonical glossarist datasets (oimlsmart/vocab) use.
- `skos:notation` — the identifiers unitsdb actually provides, as plain
  literals: the NIST identifier (`NISTu1`, `NISTu1.u3e-1/1`, …), the UnitsML
  identifier (`u:meter`, `q:length`, …), and for units the UCUM reference
  string where present (`ucum:base-unit:code:m`, …). The schemes are
  distinguishable by their patterns; no notation-scheme datatype IRIs are
  minted for them. **IEC 62720 IRDI codes are NOT present in unitsdb** (its
  identifiers are only `nist` and `unitsml` types), so no IEC 62720 notation
  is emitted — per the honest-data rule, not omitted silently.
- `skos:exactMatch` — the QUDT and BIPM SI Digital Framework reference URIs
  unitsdb records per concept (`http://qudt.org/vocab/unit/M`,
  `http://si-digital-framework.org/SI/units/metre`, `…/quantities/LENG`, …).
  UCUM strings are kept as notation only: unitsdb's `ucum:*` URNs are not
  dereferenceable UCUM codes.
- `qudt:symbol` — the unit's unicode symbol (first listed when unitsdb has
  several, e.g. liter `l`/`L`).
- `qudt:hasDimensionVector` (quantities) — the QUDT dimension-vector URI
  attached to the quantity's dimension in unitsdb `dimensions.yaml`
  (e.g. `http://qudt.org/vocab/dimensionvector/A0E0L1I0M0H0T0D0` for length);
  present for 197 of 202 quantities.
- `skos:inScheme` — the register's `skos:ConceptScheme` node, emitted in the
  aggregate file.
- quantity → unit relations are carried by `edges.json` (`hasUnit`), inverted
  from units' `quantity_references`; `primaryQuantity: true` marks the unit's
  primary quantity reference, the rest are "applicable unit" relations. Only
  units published in `si-units` get edges, so no edge dangles. Concept URIs
  use the single base `https://vocab.oimlsmart.org/vocab/<register>/concept/<id>`
  (the canonical oimlsmart datasets use two different bases; this tenant uses
  one consistently).
- Each concept file also carries a non-RDF `localizations` mirror
  (`{eng|fra: {languageCode, entryStatus, designation, sources}}`) in the
  browser-file shape the server ingest walks for the D1 `concept_sources`
  table. It is not in the `@context`; JSON-LD processors ignore it.
- Concept ids are unitsdb's `short` slugs (`meter`, `meter_per_second`,
  `length`, …) — the "symbol slug": unique within each register (verified),
  and equal to the UnitsML id minus its `u:`/`q:` prefix.

## Honest gaps (what unitsdb does NOT provide)

- **No definitions at all.** unitsdb carries names/symbols/relations only —
  there are no English or French definitions for any unit or quantity.
  `languageStats.*.definitions` is honestly 0 and the CSV definition column
  is empty. Nothing was paraphrased or imported from elsewhere.
- **French coverage is partial**: 53 of 148 units and 78 of 202 quantities
  have French designations. Concepts without French have no `fra` key at all
  (no `eng`-value copying, no machine translation).
- **No IEC 62720 IRDI codes** anywhere in unitsdb (see Typing above).
- **No quantity symbols**: unitsdb quantities have no symbol field; the id
  slug comes from unitsdb's `short` field.
- **Base-quantity list is unitsdb's, not exactly ISQ-7**: it includes
  `distance` and `monetary_value` alongside the seven canonical ISQ base
  quantities; `monetary_value` has no NIST identifier (UnitsML id only).
- **`hasUnit` edges cover published units only** (148 of 445); quantities
  whose only unit references are unpublished `non-SI_not_acceptable` units
  have no edges (38 of 202 quantities end up with zero edges).
- **Equivalence classes** (unitsdb models `energy`/`work`/`kinetic_energy`
  sharing a class, 6 quantities total) are not modeled as SKOS relations.
- **Prefixes (33), dimensions (93) and currencies (178)** are upstream data
  but are not published as registers here (out of scope for the units /
  quantities item classes).
- **No Turtle aggregate**: the build has no RDF serializer dependency, so
  `availableFormats` is `["jsonld","csv"]` — no `.ttl`, `.yaml` or `.tbx`.
  The JSON-LD aggregates are the RDF view.
- **unitsdb's own caveat, verbatim**: "Conversion factors here are not
  updated with the revised SI." (This tenant does not emit conversion
  factors at all; canonical conversion data stays upstream.)
- `prefLabel` picks the first name unitsdb lists per language (the BIPM
  spelling, e.g. "metre"); remaining names are `skos:altLabel`. For
  `mm_Hg` the first-listed name is "conventional millimeter of mercury".
