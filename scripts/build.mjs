#!/usr/bin/env node
// Build the si-units and si-quantities registers from a unitsdb checkout into
// dist/data/<register>/ in the glossarist-server ingest-compatible shape
// (manifest.json, chunks/index-NNNN.json, index.json, concepts/*.json,
// bibliography.json, and edges.json for si-quantities).
//
// Usage: node scripts/build.mjs
// Env:   UNITSDB_DIR — path to a unitsml/unitsdb checkout
//        (default: ~/src/unitsml/unitsdb)
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import { homedir } from "node:os";
import { execFileSync, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { parse as parseYaml } from "yaml";

const ROOT = resolve(import.meta.dirname, "..");
const UNITSDB = resolve(
  process.env.UNITSDB_DIR ?? join(homedir(), "src", "unitsml", "unitsdb"),
);
const OUT = join(ROOT, "dist", "data");

const URI_BASE = "https://vocab.oimlsmart.org/vocab";
const OWNER = "BIPM / NIST / CalConnect (via UnitsDB)";
const SOURCE_REPO = "https://github.com/unitsml/unitsdb";
const SCHEMA_VERSION = "1.0.0";
const CHUNK_SIZE = 500;
const LAST_UPDATED = new Date().toISOString().slice(0, 10);

// QUDT 2.x schema terms live under the slash namespace; the unitsdb YAML
// references qudt.org vocabulary URIs directly, which confirms the namespace.
const CONTEXT = {
  gloss: "https://www.glossarist.org/ontologies/",
  skos: "http://www.w3.org/2004/02/skos/core#",
  skosxl: "http://www.w3.org/2008/05/skos-xl#",
  dcterms: "http://purl.org/dc/terms/",
  rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
  rdfs: "http://www.w3.org/2000/01/rdf-schema#",
  xsd: "http://www.w3.org/2001/XMLSchema#",
  qudt: "http://qudt.org/schema/qudt/",
};

const conceptUri = (reg, id) => `${URI_BASE}/${reg}/concept/${encodeURIComponent(id)}`;
const langTag = (lang, value) => ({ "@language": lang, "@value": value });
const hash12 = (s) => createHash("sha256").update(s).digest("hex").slice(0, 12);

const unitsdbCommit = (() => {
  try {
    return execFileSync("git", ["-C", UNITSDB, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
})();

const loadYaml = (name) => parseYaml(readFileSync(join(UNITSDB, name), "utf8"));
const units = loadYaml("units.yaml").units;
const quantities = loadYaml("quantities.yaml").quantities;
const dimensions = loadYaml("dimensions.yaml").dimensions;

console.log(`unitsdb: ${UNITSDB}`);
console.log(`unitsdb commit: ${unitsdbCommit}`);
console.log(`loaded: ${units.length} units, ${quantities.length} quantities, ${dimensions.length} dimensions`);

const dimsByNist = new Map();
for (const d of dimensions) {
  for (const i of d.identifiers ?? []) if (i.type === "nist") dimsByNist.set(i.id, d);
}

// concept-level references (authorities) → ingest-compatible sources array
const sourcesOf = (entity) =>
  (entity.references ?? []).map((r) => ({
    type: r.type,
    origin: { ref: { id: r.uri, authority: r.authority } },
  }));

// register-format designations ({"eng": ..., "fra": ...}) from unitsdb names
const registerDesignations = (byLang) =>
  Object.fromEntries(["en", "fr"]
    .filter((l) => designationFor(byLang, l))
    .map((l) => [LANG_CODE[l], designationFor(byLang, l)]));
const registerAltByLang = (byLang) =>
  Object.fromEntries(["en", "fr"].map((l) => [LANG_CODE[l], altLabelsFor(byLang, l)]));

const namesByLang = (entity) => {
  const byLang = new Map();
  for (const n of entity.names ?? []) {
    if (!byLang.has(n.lang)) byLang.set(n.lang, []);
    byLang.get(n.lang).push(n.value);
  }
  return byLang;
};

// first designation per language is normative; the rest become altLabels.
const designationFor = (byLang, lang) => byLang.get(lang)?.[0] ?? null;
const altLabelsFor = (byLang, lang) => (byLang.get(lang) ?? []).slice(1);

// unitsdb names carry 2-letter lang codes; the glossarist register format and
// JSON-LD language tags use the 3-letter codes the canonical datasets use.
const LANG_CODE = { en: "eng", fr: "fra" };

const langTaggedLabels = (byLang, key) =>
  [...byLang.keys()].sort().flatMap((lang) => {
    if (key === "prefLabel") {
      const pref = designationFor(byLang, lang);
      return pref ? [langTag(LANG_CODE[lang] ?? lang, pref)] : [];
    }
    return altLabelsFor(byLang, lang).map((v) => langTag(LANG_CODE[lang] ?? lang, v));
  });

const unitsmlId = (entity) =>
  entity.identifiers?.find((i) => i.type === "unitsml")?.id ?? null;
const nistId = (entity) =>
  entity.identifiers?.find((i) => i.type === "nist")?.id ?? null;

// ---------------------------------------------------------------------------
// si-units
// ---------------------------------------------------------------------------
const unitsConfig = JSON.parse(
  readFileSync(join(ROOT, "datasets", "si-units", "config.json"), "utf8"),
);
const selectedUnits = units
  .filter((u) =>
    (u.unit_system_reference ?? []).some((s) =>
      unitsConfig.include_systems.includes(s.id),
    ),
  )
  .sort((a, b) => a.short.localeCompare(b.short));

const SYSTEM_SECTION_NAMES = {
  "si-base": "SI base units",
  SI_derived_special: "SI derived units with special names and symbols",
  "SI_derived_non-special": "Other SI derived units",
  "non-SI_acceptable": "Non-SI units accepted for use with the SI",
  "non-SI_nist_acceptable": "Non-SI units accepted for use with the SI (NIST)",
};

const unitGroupsOf = (u) =>
  (u.unit_system_reference ?? [])
    .filter((s) => unitsConfig.include_systems.includes(s.id))
    .map((s) => s.id);

const unitSymbol = (u) => u.symbols?.[0]?.unicode ?? null;

function unitConceptNode(u) {
  const id = u.short;
  const byLang = namesByLang(u);
  const notations = [nistId(u), unitsmlId(u),
    ...(u.references ?? []).filter((r) => r.authority === "ucum").map((r) => r.uri)]
    .filter(Boolean);
  const exactMatches = (u.references ?? [])
    .filter((r) => r.authority === "qudt" || r.authority === "si-digital-framework")
    .map((r) => ({ "@id": r.uri }));
  const symbol = unitSymbol(u);
  const node = {
    "@id": conceptUri("si-units", id),
    // concept-model#104 model classes (ontologies/units.ttl, post-#107):
    // gloss:Unit expands through the inline @context to
    // https://www.glossarist.org/ontologies/Unit — the canonical glossarist
    // term IRI (ontologies/prefixes.ttl SSOT). skos:Concept (aggregates'
    // SKOS layer), gloss:Concept (glossarist model) and qudt:Unit (external
    // alignment) stay; the typing is cumulative, never a switch.
    "@type": ["skos:Concept", "gloss:Concept", "gloss:Unit", "qudt:Unit"],
    "gloss:identifier": id,
    "gloss:hasStatus": { "@id": "gloss:status/valid" },
    "skos:inScheme": { "@id": `${URI_BASE}/si-units` },
    "skos:prefLabel": langTaggedLabels(byLang, "prefLabel"),
    "skos:notation": notations,
  };
  const alts = langTaggedLabels(byLang, "altLabel");
  if (alts.length) node["skos:altLabel"] = alts;
  if (exactMatches.length) node["skos:exactMatch"] = exactMatches;
  if (symbol) node["qudt:symbol"] = symbol;
  const sources = sourcesOf(u);
  if (sources.length) {
    // ingest-compat mirror (not an RDF term; ignored by JSON-LD processors).
    // The sources are concept-level (unitsdb references), shared by every
    // localization; keyed by register-format language codes.
    node.localizations = Object.fromEntries(
      [...byLang.keys()].sort().map((lang) => [LANG_CODE[lang] ?? lang, {
        languageCode: LANG_CODE[lang] ?? lang,
        entryStatus: "valid",
        designation: designationFor(byLang, lang),
        sources,
      }]),
    );
  }
  return node;
}

// ---------------------------------------------------------------------------
// si-quantities
// ---------------------------------------------------------------------------
const quantitiesConfig = JSON.parse(
  readFileSync(join(ROOT, "datasets", "si-quantities", "config.json"), "utf8"),
);
const selectedQuantities = quantities
  .filter((q) => quantitiesConfig.include_quantity_types.includes(q.quantity_type))
  .sort((a, b) => a.short.localeCompare(b.short));

const QTY_SECTION_NAMES = {
  base: "Base quantities",
  derived: "Derived quantities",
};

const dimensionVectorUri = (q) => {
  const d = dimsByNist.get(q.dimension_reference?.id);
  return d?.references?.find((r) => r.authority === "qudt")?.uri ?? null;
};

function quantityConceptNode(q) {
  const id = q.short;
  const byLang = namesByLang(q);
  const notations = [nistId(q), unitsmlId(q)].filter(Boolean);
  const exactMatches = (q.references ?? [])
    .filter((r) => r.authority === "qudt" || r.authority === "si-digital-framework")
    .map((r) => ({ "@id": r.uri }));
  const dv = dimensionVectorUri(q);
  const node = {
    "@id": conceptUri("si-quantities", id),
    // concept-model#104 model classes (ontologies/units.ttl, post-#107):
    // gloss:QuantityKind expands through the inline @context to
    // https://www.glossarist.org/ontologies/QuantityKind — the canonical
    // glossarist term IRI (ontologies/prefixes.ttl SSOT). skos:Concept,
    // gloss:Concept and qudt:QuantityKind (external alignment) stay.
    "@type": ["skos:Concept", "gloss:Concept", "gloss:QuantityKind", "qudt:QuantityKind"],
    "gloss:identifier": id,
    "gloss:hasStatus": { "@id": "gloss:status/valid" },
    "skos:inScheme": { "@id": `${URI_BASE}/si-quantities` },
    "skos:prefLabel": langTaggedLabels(byLang, "prefLabel"),
    "skos:notation": notations,
  };
  const alts = langTaggedLabels(byLang, "altLabel");
  if (alts.length) node["skos:altLabel"] = alts;
  if (exactMatches.length) node["skos:exactMatch"] = exactMatches;
  if (dv) node["qudt:hasDimensionVector"] = { "@id": dv };
  const sources = sourcesOf(q);
  if (sources.length) {
    // ingest-compat mirror (not an RDF term; ignored by JSON-LD processors).
    // The sources are concept-level (unitsdb references), shared by every
    // localization; keyed by register-format language codes.
    node.localizations = Object.fromEntries(
      [...byLang.keys()].sort().map((lang) => [LANG_CODE[lang] ?? lang, {
        languageCode: LANG_CODE[lang] ?? lang,
        entryStatus: "valid",
        designation: designationFor(byLang, lang),
        sources,
      }]),
    );
  }
  return node;
}

// quantity → unit edges ("hasUnit"), inverted from units' quantity_references.
// Only units published in si-units get edges, so no edge dangles.
const qtyNistToId = new Map();
for (const q of selectedQuantities) {
  const n = nistId(q);
  if (n) qtyNistToId.set(n, q.short);
}
const edges = [];
for (const u of selectedUnits) {
  for (const ref of u.quantity_references ?? []) {
    const qtyId = qtyNistToId.get(ref.id);
    if (!qtyId) continue;
    edges.push({
      source: conceptUri("si-quantities", qtyId),
      target: conceptUri("si-units", u.short),
      type: "hasUnit",
      label: designationFor(namesByLang(u), "en") ?? u.short,
      primaryQuantity: Boolean(ref.primary),
      register: "si-quantities",
    });
  }
}
edges.sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target));

// ---------------------------------------------------------------------------
// shared emitters
// ---------------------------------------------------------------------------
const BIBLIOGRAPHY = {
  bibliography: [
    {
      urn: "bipm:si-brochure-9ed-2019",
      id: "bipm:si-brochure-9ed-2019",
      title: "The International System of Units (SI Brochure), 9th edition (2019)",
      uri: "https://www.bipm.org/en/publications/si-brochure",
      role: "normative",
    },
    {
      urn: "bipm:si-digital-framework",
      id: "bipm:si-digital-framework",
      title: "BIPM SI Digital Framework",
      uri: "https://si-digital-framework.org",
      role: "normative",
    },
    {
      urn: "nist:sp-811-2008",
      id: "nist:sp-811-2008",
      title: "NIST Special Publication 811: Guide for the Use of the International System of Units (SI), 2008 edition",
      uri: "https://www.nist.gov/pml/special-publication-811",
      role: "normative",
    },
    {
      urn: "iso:80000-series",
      id: "iso:80000-series",
      title: "ISO 80000 and IEC 80000 series: Quantities and units",
      uri: "https://www.iso.org/standard/30669.html",
      role: "normative",
    },
    {
      urn: "cardarelli:2003",
      id: "cardarelli:2003",
      title: "F. Cardarelli, Encyclopaedia of Scientific Units, Weights and Measures: Their SI Equivalences and Origins (Springer, 2003)",
      role: "informative",
    },
  ],
};

function csvEscape(v) {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function writeRegister(reg, { title, description, tags, color, concepts, nodes, sections,
  relationshipCount, edgesPath }) {
  const dir = join(OUT, reg);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "chunks"), { recursive: true });
  mkdirSync(join(dir, "concepts"), { recursive: true });

  const chunkEntries = concepts.map((c) => ({
    id: c.id,
    designations: c.designations,
    groups: c.groups,
    status: "valid",
    ...(c.designations.eng ? { eng: c.designations.eng } : {}),
  }));

  const chunks = [];
  for (let i = 0; i * CHUNK_SIZE < chunkEntries.length; i++) {
    const slice = chunkEntries.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    const file = `index-${String(i).padStart(4, "0")}.json`;
    const body = JSON.stringify({ registerId: reg, chunkIndex: i, concepts: slice });
    writeFileSync(join(dir, "chunks", file), body);
    chunks.push({ file, count: slice.length, hash: hash12(body) });
  }

  for (const c of concepts) {
    writeFileSync(join(dir, "concepts", `${encodeURIComponent(c.id)}.json`),
      JSON.stringify(c.node, null, 2) + "\n");
  }

  const schemeNode = {
    "@id": `${URI_BASE}/${reg}`,
    "@type": ["skos:ConceptScheme"],
    "dcterms:title": title,
    "dcterms:identifier": reg,
    "dcterms:description": description,
    "skos:hasTopConcept": nodes.map((n) => ({ "@id": n["@id"] })),
  };
  const aggregate = { "@context": CONTEXT, "@graph": [schemeNode, ...nodes] };
  writeFileSync(join(dir, `${reg}.jsonld`), JSON.stringify(aggregate, null, 2) + "\n");

  const csvHeader = "termid,uri,status,section,language,term,alt_terms,definition,notes,examples,sources,source_links";
  const csvLines = [csvHeader];
  for (const c of concepts) {
    for (const lang of Object.keys(c.designations).sort()) {
      const refUris = (c.node.localizations?.[lang]?.sources ?? [])
        .map((s) => s.origin.ref.id).join("; ");
      csvLines.push([
        c.id, c.uri, "valid", c.groups.join(" "), lang,
        c.designations[lang],
        (c.altByLang[lang] ?? []).join("; "),
        "", "", "", refUris, "",
      ].map(csvEscape).join(","));
    }
  }
  const csv = "﻿" + csvLines.join("\n") + "\n";
  writeFileSync(join(dir, `${reg}.csv`), csv);

  if (edgesPath && edges.length) {
    writeFileSync(join(dir, "edges.json"), JSON.stringify({
      registerId: reg,
      edgeCount: edges.length,
      edges,
    }, null, 2) + "\n");
  }

  writeFileSync(join(dir, "bibliography.json"), JSON.stringify(BIBLIOGRAPHY, null, 2) + "\n");

  // concept-level sources are shared across localizations; count once each
  const sourceCount = concepts.reduce(
    (n, c) => {
      const locs = Object.values(c.node.localizations ?? {});
      return n + (locs[0]?.sources?.length ?? 0);
    }, 0);

  const languageStats = {};
  for (const lang of ["eng", "fra"]) {
    const terms = concepts.filter((c) => c.designations[lang]).length;
    if (terms) languageStats[lang] = { terms, definitions: 0 };
  }

  const manifest = {
    id: reg,
    datasetUri: `urn:unitsml:unitsdb:${reg}`,
    title,
    description,
    owner: OWNER,
    baseUrl: `/data/${reg}`,
    languages: Object.keys(languageStats).length ? Object.keys(languageStats) : ["eng"],
    conceptCount: concepts.length,
    sourceCount: Math.round(sourceCount),
    relationshipCount,
    conceptUrlTemplate: "{baseUrl}/concepts/{conceptId}.json",
    indexUrl: "{baseUrl}/index.json",
    uriBase: URI_BASE,
    status: "valid",
    schemaVersion: SCHEMA_VERSION,
    tags,
    lastUpdated: LAST_UPDATED,
    sourceRepo: SOURCE_REPO,
    sourceCommit: unitsdbCommit,
    chunkSize: CHUNK_SIZE,
    color,
    languageStats,
    availableFormats: ["jsonld", "csv"],
    hasBibliography: true,
    hasImages: false,
    languageOrder: Object.keys(languageStats),
    editionStatus: "current",
    ordering: "alphabetical",
    sections,
    bulkFormats: [
      { file: `${reg}.csv`, format: "csv", size: Buffer.byteLength(csv) },
      { file: `${reg}.jsonld`, format: "jsonld", size: Buffer.byteLength(JSON.stringify(aggregate)) },
    ],
  };
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));

  const index = {
    registerId: reg,
    schemaVersion: SCHEMA_VERSION,
    conceptCount: concepts.length,
    chunkSize: CHUNK_SIZE,
    chunks,
    concepts: chunkEntries,
  };
  writeFileSync(join(dir, "index.json"), JSON.stringify(index));
  const indexMeta = {
    registerId: reg,
    schemaVersion: SCHEMA_VERSION,
    conceptCount: concepts.length,
    chunkSize: CHUNK_SIZE,
    chunks,
  };
  writeFileSync(join(dir, "index-meta.json"), JSON.stringify(indexMeta));

  console.log(`${reg}: ${concepts.length} concepts, ${chunks.length} chunk(s), ${relationshipCount} relationships, ${manifest.sourceCount} sources`);
}

const unitConcepts = selectedUnits.map((u) => {
  const byLang = namesByLang(u);
  return {
    id: u.short,
    uri: conceptUri("si-units", u.short),
    designations: registerDesignations(byLang),
    altByLang: registerAltByLang(byLang),
    groups: unitGroupsOf(u),
    node: unitConceptNode(u),
  };
});

const quantityConcepts = selectedQuantities.map((q) => {
  const byLang = namesByLang(q);
  return {
    id: q.short,
    uri: conceptUri("si-quantities", q.short),
    designations: registerDesignations(byLang),
    altByLang: registerAltByLang(byLang),
    groups: [q.quantity_type],
    node: quantityConceptNode(q),
  };
});

writeRegister("si-units", {
  title: "SI Units",
  description: "SI base units, SI derived units (with and without special names and symbols) and non-SI units accepted for use with the SI, from UnitsDB. English and French designations come from the BIPM SI Brochure and SI Digital Framework via UnitsDB.",
  tags: ["si", "units", "unitsdb", "metrology"],
  color: { light: "#0F6BAE", dark: "#3B82F6" },
  concepts: unitConcepts,
  nodes: unitConcepts.map((c) => c.node),
  sections: unitsConfig.include_systems.map((id) => ({
    id,
    names: { eng: SYSTEM_SECTION_NAMES[id] ?? id },
  })),
  relationshipCount: 0,
});

writeRegister("si-quantities", {
  title: "ISQ Quantities",
  description: "International System of Quantities (ISQ) quantities from UnitsDB: base and derived quantities with English and French designations from BIPM sources, linked to their SI units by hasUnit relations (edges.json).",
  tags: ["isq", "quantities", "si", "unitsdb"],
  color: { light: "#0E7C66", dark: "#14B8A6" },
  concepts: quantityConcepts,
  nodes: quantityConcepts.map((c) => c.node),
  sections: quantitiesConfig.include_quantity_types.map((id) => ({
    id,
    names: { eng: QTY_SECTION_NAMES[id] ?? id },
  })),
  relationshipCount: edges.length,
  edgesPath: true,
});

console.log(`done → ${OUT}`);
console.log(`unitsdb commit recorded in manifests: ${unitsdbCommit}`);
