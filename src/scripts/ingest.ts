// src/scripts/ingest.ts
// Document ingestion pipeline: Load → Chunk → Embed → Store
//
// Run with:
//   npx tsx src/scripts/ingest.ts
//
// This script is intentionally a standalone runnable file, not an HTTP endpoint.
// Ingestion is a one-off (or periodic) background operation, not a request handler.

import fs from 'fs';
import path from 'path';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { embedTexts, EMBEDDING_DIMENSION } from '../services/embedding.service';
import { pool, query } from '../db/pool';
import { config } from '../config';

// ── Constants ──────────────────────────────────────────────────────────────────

// All documents to ingest. Add new entries here to include additional files.
// Each entry maps a file path (relative to project root) to the logical source
// name stored in the DB. The source name is used for idempotency: rerunning
// ingest skips any (source, chunk_index) pair that already exists.
const DOCUMENTS: Array<{ filePath: string; source: string }> = [
  {
    filePath: path.resolve(__dirname, '../../data/makerverse.txt'),
    source: 'makerverse.txt',
  },
  {
    filePath: path.resolve(__dirname, '../../data/quotation-workflow.txt'),
    source: 'quotation-workflow.txt',
  },
];

// Chunking parameters — chosen for this specific document:
//
// chunkSize = 500 characters (~80-100 words):
//   makerverse.txt has short paragraphs of ~50-100 words each.
//   500 chars keeps one full paragraph per chunk, giving the LLM focused context.
//   If chunks were too large (>2000 chars), you'd pass more noise than signal.
//
// chunkOverlap = 50 characters:
//   ~10% overlap. A sentence at the end of chunk N appears at the start of
//   chunk N+1, so context is never completely lost at a boundary.
//   For a smooth, readable 310-word document, 50 chars is enough.
const CHUNK_SIZE    = 500;
const CHUNK_OVERLAP = 50;

// ── Types ──────────────────────────────────────────────────────────────────────

interface StoredChunk {
  id: number;
  source: string;
  chunk_index: number;
  chunk_text: string;
  created_at: Date;
}

// ── Stage 1: Load ──────────────────────────────────────────────────────────────

function loadDocument(filePath: string): string {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Document not found: ${filePath}`);
  }
  const text = fs.readFileSync(filePath, 'utf-8');
  console.log(`✅ Loaded: ${path.basename(filePath)} (${text.length} chars)`);
  return text;
}

// ── Stage 2: Chunk ─────────────────────────────────────────────────────────────
//
// WHY RecursiveCharacterTextSplitter?
//   It tries to split on paragraph breaks (\n\n) first, then sentence breaks
//   (\n), then word breaks (" "). This preserves natural language structure
//   better than a simple fixed-length slice.
//
// The `@langchain/textsplitters` package contains ONLY the splitting logic —
// no LLM clients, no agents, no embeddings. It's a tiny, focused library.

async function chunkDocument(text: string): Promise<string[]> {
  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize:    CHUNK_SIZE,
    chunkOverlap: CHUNK_OVERLAP,
    // Separator priority: paragraph → line → word → character
    separators: ['\n\n', '\n', ' ', ''],
  });

  const chunks = await splitter.splitText(text);
  console.log(`✅ Split into ${chunks.length} chunks (size=${CHUNK_SIZE}, overlap=${CHUNK_OVERLAP})`);
  chunks.forEach((c, i) =>
    console.log(`   Chunk ${i}: ${c.length} chars | "${c.slice(0, 60).replace(/\n/g, ' ')}..."`)
  );
  return chunks;
}

// ── Stage 3+4: Embed and Store ─────────────────────────────────────────────────
//
// WHY store in one step?
//   We embed sequentially (chunk 0 → embed → insert, chunk 1 → ...) so if
//   the process is interrupted mid-way, already-stored chunks are not lost.
//   ON CONFLICT DO NOTHING means safe partial re-runs too.
//
// WHY pgvector's array literal syntax ('[1.0, 2.0, ...]'::vector)?
//   The pg driver doesn't know about the VECTOR type natively.
//   We pass the embedding as a JSON-stringified array string and cast it
//   to ::vector in the SQL. pgvector parses it correctly.

async function embedAndStore(
  chunks: string[],
  source: string
): Promise<number> {
  let inserted = 0;

  console.log(`\n📡 Generating embeddings and storing chunks...`);
  console.log(`   Using embedding model: ${config.gemini.embeddingModel} (dim=${EMBEDDING_DIMENSION})`);

  for (let i = 0; i < chunks.length; i++) {
    const chunkText = chunks[i];

    console.log(`\n  [${i + 1}/${chunks.length}] Embedding chunk ${i}...`);

    // Generate the embedding vector for this chunk
    const [embedding] = await embedTexts([chunkText]);

    // Sanity check: dimension must match VECTOR(3072) in the schema
    if (embedding.length !== EMBEDDING_DIMENSION) {
      throw new Error(
        `Expected ${EMBEDDING_DIMENSION}-dim vector, got ${embedding.length}. ` +
        `Schema and model are out of sync.`
      );
    }

    // Insert with ON CONFLICT DO NOTHING for idempotency.
    // The unique index on (source, chunk_index) enforces uniqueness.
    // pgvector requires the embedding as a string '[f1,f2,...]' cast to ::vector.
    const rows = await query<{ id: number }>(
      `INSERT INTO document_chunks (source, chunk_index, chunk_text, embedding)
       VALUES ($1, $2, $3, $4::vector)
       ON CONFLICT (source, chunk_index) DO NOTHING
       RETURNING id`,
      [source, i, chunkText, JSON.stringify(embedding)]
    );

    if (rows.length > 0) {
      console.log(`  ✅ Stored chunk ${i} → row id ${rows[0].id}`);
      inserted++;
    } else {
      console.log(`  ⚠️  Chunk ${i} already exists — skipped`);
    }
  }

  return inserted;
}

// ── Main ───────────────────────────────────────────────────────────────────────

async function main() {
  console.log('═══════════════════════════════════════════');
  console.log('  MakerVerse RAG Ingestion Pipeline');
  console.log('═══════════════════════════════════════════\n');

  let totalInserted = 0;
  let totalChunks = 0;

  try {
    for (const doc of DOCUMENTS) {
      console.log(`\n── Processing: ${doc.source} ──`);

      // Stage 1: Load
      const text = loadDocument(doc.filePath);

      // Stage 2: Chunk
      const chunks = await chunkDocument(text);

      // Stage 3 + 4: Embed + Store
      const inserted = await embedAndStore(chunks, doc.source);

      totalChunks += chunks.length;
      totalInserted += inserted;

      console.log(`\n  📄 ${doc.source}: ${chunks.length} chunks, ${inserted} inserted, ${chunks.length - inserted} skipped`);
    }

    console.log('\n═══════════════════════════════════════════');
    console.log(`  ✅ Ingestion complete`);
    console.log(`  📚 Documents : ${DOCUMENTS.length}`);
    console.log(`  🔢 Total chunks: ${totalChunks}`);
    console.log(`  💾 Inserted  : ${totalInserted}`);
    console.log(`  ⏭️  Skipped   : ${totalChunks - totalInserted} (already existed)`);
    console.log('═══════════════════════════════════════════');

  } catch (err) {
    console.error('\n❌ Ingestion failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  } finally {
    // Always close the DB pool so the process exits cleanly
    await pool.end();
  }
}

main();
