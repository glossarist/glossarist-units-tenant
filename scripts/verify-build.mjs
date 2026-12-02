#!/usr/bin/env node
// Smoke-check the built registers in dist/data/ against the build contract:
//   - si-units: 126 concepts, si-quantities: 200 concepts
//   - every concept node carries the exact 4-type set
//     (skos:Concept, gloss:Concept, gloss:Unit, qudt:Unit) for si-units and
//     (skos:Concept, gloss:Concept, gloss:QuantityKind, qudt:QuantityKind)
//     for si-quantities (concept-model#104 typing)
//   - manifest / index / chunks / concepts / jsonld / csv / bibliography /
//     edges are internally consistent and complete (no dangling edges)
//
// Usage: node scripts/verify-build.mjs   (run after `npm run build`)
// Exits non-zero, listing every failure, if any check fails.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, "dist", "data");
const URI_BASE = "https://vocab.oimlsmart.org/vocab";

const EXPECTED = {
  "si-units": {
    conceptCount: 126,
    types: ["skos:Concept", "gloss:Concept", "gloss:Unit", "qudt:Unit"],
    hasEdges: false,
  },
  "si-quantities": {
    conceptCount: 200,
    types: ["skos:Concept", "gloss:Concept", "gloss:QuantityKind", "qudt:QuantityKind"],
    hasEdges: true,
  },
};
const CSV_HEADER =
  "termid,uri,status,section,language,term,alt_terms,definition,notes,examples,sources,source_links";
const BIBLIOGRAPHY_ENTRIES = 5;

const errors = [];
const fail = (msg) => errors.push(msg);
const check = (cond, msg) => { if (!cond) fail(msg); return cond; };
const hash12 = (s) => createHash("sha256").update(s).digest("hex").slice(0, 12);
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

// concept URIs across ALL registers — edges and jsonld nodes may cross registers
const allUris = new Set();

for (const [reg, want] of Object.entries(EXPECTED)) {
  const dir = join(OUT, reg);
  if (!check(existsSync(dir), `${reg}: dist/data/${reg} missing — run \`npm run build\` first`)) {
    continue;
  }

  // manifest
  const manifest = readJson(join(dir, "manifest.json"));
  check(manifest.id === reg, `${reg}: manifest.id is ${JSON.stringify(manifest.id)}`);
  check(manifest.conceptCount === want.conceptCount,
    `${reg}: manifest.conceptCount is ${manifest.conceptCount}, expected ${want.conceptCount}`);
  check(Array.isArray(manifest.sections) && manifest.sections.length > 0,
    `${reg}: manifest.sections empty`);
  for (const fmt of ["jsonld", "csv"]) {
    check(manifest.availableFormats?.includes(fmt), `${reg}: manifest.availableFormats lacks ${fmt}`);
    check(manifest.bulkFormats?.some((f) => f.format === fmt), `${reg}: manifest.bulkFormats lacks ${fmt}`);
  }

  // index + chunks
  const index = readJson(join(dir, "index.json"));
  check(index.conceptCount === want.conceptCount,
    `${reg}: index.conceptCount is ${index.conceptCount}, expected ${want.conceptCount}`);
  const chunkSum = (index.chunks ?? []).reduce((n, c) => n + c.count, 0);
  check(chunkSum === want.conceptCount,
    `${reg}: chunks cover ${chunkSum} concepts, expected ${want.conceptCount}`);
  const chunkIds = [];
  for (const chunk of index.chunks ?? []) {
    const path = join(dir, "chunks", chunk.file);
    if (!check(existsSync(path), `${reg}: chunk file ${chunk.file} missing`)) continue;
    const body = readFileSync(path, "utf8");
    check(hash12(body) === chunk.hash, `${reg}: chunk ${chunk.file} hash mismatch`);
    const parsed = JSON.parse(body);
    check(parsed.registerId === reg, `${reg}: chunk ${chunk.file} registerId wrong`);
    check(parsed.concepts.length === chunk.count, `${reg}: chunk ${chunk.file} count mismatch`);
    for (const entry of parsed.concepts) chunkIds.push(entry.id);
  }
  const indexIds = (index.concepts ?? []).map((c) => c.id);
  check(JSON.stringify(chunkIds) === JSON.stringify(indexIds),
    `${reg}: chunk entries differ from index.concepts`);

  // per-concept files: presence, @type set, identifier/uri wiring
  const conceptsDir = join(dir, "concepts");
  const files = readdirSync(conceptsDir).filter((f) => f.endsWith(".json"));
  check(files.length === want.conceptCount,
    `${reg}: ${files.length} concept files, expected ${want.conceptCount}`);
  const conceptUris = new Set();
  for (const id of indexIds) {
    const file = `${encodeURIComponent(id)}.json`;
    const path = join(conceptsDir, file);
    if (!check(existsSync(path), `${reg}: concept file ${file} missing`)) continue;
    const node = readJson(path);
    const types = [...(node["@type"] ?? [])].sort();
    check(JSON.stringify(types) === JSON.stringify([...want.types].sort()),
      `${reg}/${id}: @type is [${node["@type"]}], expected [${want.types.join(", ")}]`);
    check(node["gloss:identifier"] === id, `${reg}/${id}: gloss:identifier mismatch`);
    const uri = `${URI_BASE}/${reg}/concept/${encodeURIComponent(id)}`;
    check(node["@id"] === uri, `${reg}/${id}: @id is ${node["@id"]}`);
    check(node["skos:inScheme"]?.["@id"] === `${URI_BASE}/${reg}`,
      `${reg}/${id}: skos:inScheme wrong`);
    check(Array.isArray(node["skos:prefLabel"]) && node["skos:prefLabel"].length > 0,
      `${reg}/${id}: no skos:prefLabel`);
    conceptUris.add(node["@id"]);
    allUris.add(node["@id"]);
  }
  const extra = files.filter((f) => !indexIds.includes(decodeURIComponent(f.slice(0, -5))));
  check(extra.length === 0, `${reg}: concept files not in index: ${extra.join(", ")}`);

  // jsonld aggregate: scheme node + every concept, nothing else
  const aggregate = readJson(join(dir, `${reg}.jsonld`));
  const graph = aggregate["@graph"] ?? [];
  check(graph.length === want.conceptCount + 1,
    `${reg}: ${reg}.jsonld @graph has ${graph.length} nodes, expected ${want.conceptCount + 1}`);
  check(graph[0]?.["@type"]?.includes("skos:ConceptScheme"),
    `${reg}: ${reg}.jsonld @graph[0] is not a skos:ConceptScheme`);
  check((graph[0]?.["skos:hasTopConcept"] ?? []).length === want.conceptCount,
    `${reg}: scheme skos:hasTopConcept count wrong`);
  for (const node of graph.slice(1)) {
    check(conceptUris.has(node["@id"]), `${reg}: ${reg}.jsonld contains unknown node ${node["@id"]}`);
  }

  // csv: BOM + header
  const csv = readFileSync(join(dir, `${reg}.csv`), "utf8");
  check(csv.charCodeAt(0) === 0xfeff, `${reg}: ${reg}.csv lacks UTF-8 BOM`);
  check(csv.slice(1).split("\n", 2)[0] === CSV_HEADER, `${reg}: ${reg}.csv header wrong`);
  check(csv.split("\n").length - 1 > want.conceptCount,
    `${reg}: ${reg}.csv has fewer rows than concepts`);

  // bibliography + index-meta
  check((readJson(join(dir, "bibliography.json")).bibliography ?? []).length === BIBLIOGRAPHY_ENTRIES,
    `${reg}: bibliography.json does not have ${BIBLIOGRAPHY_ENTRIES} entries`);
  const meta = readJson(join(dir, "index-meta.json"));
  check(meta.conceptCount === index.conceptCount
    && JSON.stringify(meta.chunks) === JSON.stringify(index.chunks),
    `${reg}: index-meta.json disagrees with index.json`);

  console.log(`${reg}: ${want.conceptCount} concepts  types: [${want.types.join(", ")}]`);

  // edges (si-quantities): structure checked per register; resolvability is
  // checked after the loop since edges cross registers (quantity → unit)
  if (want.hasEdges) {
    const edgesData = readJson(join(dir, "edges.json"));
    const count = edgesData.edges?.length ?? 0;
    check(count === edgesData.edgeCount, `${reg}: edges.json edgeCount disagrees with edges array`);
    check(count === manifest.relationshipCount,
      `${reg}: edges.json edgeCount disagrees with manifest.relationshipCount`);
    check(count > 0, `${reg}: edges.json has no edges`);
    for (const e of edgesData.edges) {
      check(e.type === "hasUnit", `${reg}: edge with type ${JSON.stringify(e.type)}`);
    }
    console.log(`${reg}: ${count} hasUnit edges`);
  }
}

// cross-register resolvability: no edge may dangle
for (const reg of Object.keys(EXPECTED)) {
  if (!EXPECTED[reg].hasEdges || !existsSync(join(OUT, reg))) continue;
  const { edges } = readJson(join(OUT, reg, "edges.json"));
  const dangling = edges.filter((e) => !allUris.has(e.source) || !allUris.has(e.target));
  check(dangling.length === 0,
    `${reg}: ${dangling.length} edges point at unpublished concepts: ` +
    dangling.slice(0, 3).map((e) => `${e.source} → ${e.target}`).join("; "));
  if (dangling.length === 0) console.log(`${reg}: all edges resolve within the two registers`);
}

if (errors.length) {
  console.error(`\nverify-build: FAILED (${errors.length} problem${errors.length === 1 ? "" : "s"})`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log("verify-build: OK");
