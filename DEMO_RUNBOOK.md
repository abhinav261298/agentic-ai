
## Architecture Overview

```
HTTP Client
    │
    ▼
Express Router  (/api/assistant, /api/rag, /api/agent)
    │
    ├── assistant.controller → gemini.service    (Part 1: direct LLM)
    │
    ├── rag.controller → rag.service             (Part 2: RAG pipeline)
    │       ├── embedding.service  (Gemini embedContent)
    │       ├── retrieval.service  (pgvector cosine search)
    │       └── gemini.service     (generateContent with context)
    │
    └── agent.controller → agent.service         (Part 3: tool-calling)
            ├── getPlatformCapabilities (pure TS, no DB)
            └── searchKnowledgeBase → retrieval.service
                                            │
                                            ▼
                                     PostgreSQL + pgvector
                                     (13 chunks, 2 documents)




Feedback:
UI, PPT
RAG documents are small, option to give user uploads for eg 20 mb or 200 mb: pdf upload or website crawlng, eg talentica documents we can add
chunks size to increase





---

## Part 1 — Basic Gemini Integration

**What it shows:** Direct Gemini call, no DB, no context injection.

```bash
# Simple chat
curl -s -X POST http://localhost:3000/api/assistant/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "What is RAG in AI? Answer in 2 sentences."}'
```

```bash
# Summarize text
curl -s -X POST http://localhost:3000/api/assistant/summarize \
  -H "Content-Type: application/json" \
  -d '{"text": "MakerVerse is a manufacturing quotation platform. Customers upload STEP, STP, or STL files. The system supports CNC machining, FDM, SLS, and SLA. Suppliers review requests and provide pricing and delivery information.", "style": "bullet-points"}'
```

```bash
# Improve text
curl -s -X POST http://localhost:3000/api/assistant/improve \
  -H "Content-Type: application/json" \
  -d '{"text": "makerverse help customer upload file and get quote from supplier", "goal": "professional"}'
```

---

## Part 2 — RAG (Retrieval-Augmented Generation)

> The corpus has 2 documents: `makerverse.txt` (6 chunks) and `quotation-workflow.txt` (7 chunks), 13 chunks total.

**What it shows:** Question → embed → pgvector search → Gemini answer grounded in retrieved chunks.

```bash
# Question answered from makerverse.txt
curl -s -X POST http://localhost:3000/api/rag/ask \
  -H "Content-Type: application/json" \
  -d '{"question": "What manufacturing technologies does MakerVerse support?"}'
```

```bash
# Question answered from quotation-workflow.txt (new doc)
curl -s -X POST http://localhost:3000/api/rag/ask \
  -H "Content-Type: application/json" \
  -d '{"question": "What information does a customer provide when submitting a quotation request?", "topK": 3}'
```

```bash
# Multi-document question (retrieves from both files)
curl -s -X POST http://localhost:3000/api/rag/ask \
  -H "Content-Type: application/json" \
  -d '{"question": "Describe audit and tracking.", "topK": 5}'
```

```bash
# Correct abstention — not in any document
curl -s -X POST http://localhost:3000/api/rag/ask \
  -H "Content-Type: application/json" \
  -d '{"question": "What payment gateway does MakerVerse use?"}'
```

**What to point out in the response:**
- `sources` array shows which chunks were retrieved and their `distance` scores
- `answer` is grounded only in those chunks
- For the abstention case, Gemini says "The available documents do not contain enough information"

---

## Part 3 — Tool-Calling Agent

**What it shows:** Agent loop — Gemini decides which tool to call, backend executes it, result feeds back into Gemini.

```bash
# Uses getPlatformCapabilities (structured data, no DB)
curl -s -X POST http://localhost:3000/api/agent/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "What manufacturing technologies and CAD file formats does MakerVerse support?"}'
```

```bash
# Uses searchKnowledgeBase (pgvector retrieval)
curl -s -X POST http://localhost:3000/api/agent/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "How are suppliers onboarded to the MakerVerse platform?"}'
```

```bash
# Uses both tools
curl -s -X POST http://localhost:3000/api/agent/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "What AWS services does MakerVerse use and how does background processing work?"}'
```

```bash
# No tool call — unrelated question
curl -s -X POST http://localhost:3000/api/agent/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "What is the capital of France?"}'
```

**What to point out in the response:**
- `toolCallsMade` array shows exactly which tools Gemini requested
- `meta.iterationsUsed` shows how many Gemini round-trips occurred
- `meta.maxIterations` shows the safety cap (5)

---



<!-- 

MakerVerse Manufacturing Platform

MakerVerse is a manufacturing quotation platform that allows customers
to request manufacturing quotes by uploading 3D CAD files.

Customers can upload STEP, STP, and STL files for manufacturing
requirements. The platform supports multiple manufacturing technologies,
including CNC machining, FDM, SLS, and SLA.

When a customer uploads a CAD file, the system processes the file and
uses information such as manufacturing technology, material, finishing
requirements, and part characteristics to support quotation generation.

Customers can create a quotation request and submit it to suppliers.
Suppliers can review quotation requests and provide their pricing and
delivery information.

The platform supports multiple suppliers. Supplier data and supplier
operations are isolated from other suppliers using tenant-level data
isolation.

Authentication and authorization are used to control access to the
platform. Different users can have different roles and permissions.
Role-Based Access Control is used to restrict access to protected
operations.

Suppliers can be invited to the platform through an email invitation
process. The invitation contains a secure token that allows the invited
supplier to complete registration.

The platform uses PostgreSQL as its primary relational database.
Backend services are implemented using Node.js and TypeScript.

Background processing is used for operations such as sending supplier
notifications, processing scheduled activities, and generating reports.

AWS services such as S3, SQS, SNS, and Lambda can be used for file
storage, asynchronous processing, notifications, and background
workflows.

The platform also integrates with external services for business
operations. These integrations can include inventory management,
purchase orders, supplier workflows, and document management.

A quotation can go through multiple business states before it becomes
an order. The system needs to maintain data consistency when multiple
requests are processed concurrently.

Audit information can be maintained for important business operations
so that changes and actions can be tracked.

The platform is designed as a backend-heavy enterprise application
with APIs consumed by web-based frontend applications.







## Part 4 — RAG Evaluation (optional, runs ~3–5 min)

```bash
# Fast mode (heuristics only, no LLM judge calls — takes ~1 min)
npm run eval -- --fast

# Full mode (Gemini as judge — takes 3–5 min, may hit rate limits)
npm run eval
```

Output: terminal summary + `eval-report.md` in the project root.

**What it shows:** Recall@3, Precision@3, MRR, faithfulness %, abstention accuracy across 18 benchmark questions.

---

## Re-ingestion (if needed)

If you need to ingest both documents from scratch:

```bash
# Check current DB state
PGPASSWORD=postgres psql -U postgres -d gen_ai_db \
  -c "SELECT source, COUNT(*) as chunks FROM document_chunks GROUP BY source;"

# Re-run ingestion (skips existing chunks, idempotent)
npm run ingest
```

---

## Unit Tests

```bash
# All tests (31 tests, ~1 s, no DB/API needed)
npm test

# Agent tests only
npx jest --runInBand --forceExit --testPathPatterns="agent.service"
```
 -->
