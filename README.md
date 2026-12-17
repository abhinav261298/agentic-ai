# Gen-AI RAG & Agentic Assistant

A full-stack Generative AI application built with **TypeScript, Express, Google Gemini, PostgreSQL (`pgvector`), and React (Vite)**. It demonstrates direct LLM interactions, Retrieval-Augmented Generation (RAG) over uploaded PDFs/webpages, and tool-calling agents.

## What's Inside (Completed)

- **Gemini Assistant API (`/api/assistant`)**
  - `POST /api/assistant/chat` — direct conversational chat
  - `POST /api/assistant/summarize` — text summarization
  - `POST /api/assistant/improve` — text rewriting/improvement
- **RAG Pipeline (`/api/rag`)**
  - `POST /api/rag/ask` — embeds questions with `gemini-embedding-001`, retrieves matching chunks via `pgvector` cosine similarity, and generates grounded answers
- **Document & Website Ingestion (`/api/documents`)**
  - `POST /api/documents/upload` — upload PDF files (up to 10 MB), extract text, chunk, deduplicate by content hash, and store embeddings
  - `POST /api/documents/website` — scrape and ingest content from a webpage URL
  - `GET /api/documents` & `DELETE /api/documents/:id` — list ingestion status and delete documents
- **Tool-Calling Agent (`/api/agent`)**
  - `POST /api/agent/chat` — agent loop using tools (`getPlatformCapabilities` and `searchKnowledgeBase`)
- **Frontend UI (`frontend/`)**
  - React + Vite + Tailwind CSS chat interface with session chat history, PDF upload, website URL ingestion, and knowledge base sidebar
- **Evaluation & Tests**
  - Retrieval and grounding evaluation runner (`src/scripts/evaluate.ts`)
  - Jest unit tests across services, agent, website scraping, and evaluation (`src/__tests__/`)

## Prerequisites

- Node.js (v18+ recommended)
- PostgreSQL with the `pgvector` extension installed
- A Google Gemini API key (configured in `.env`)

## Setup

- **Install dependencies**
  ```bash
  # Backend
  npm install

  # Frontend
  cd frontend && npm install && cd ..
  ```
- **Configure environment variables**
  - Copy `.env.example` to `.env` and fill in `GEMINI_API_KEY` and PostgreSQL settings (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`).
  - Copy `frontend/.env.example` to `frontend/.env` (defaults to `VITE_API_BASE_URL=http://localhost:3000`).
- **Run database migrations** (in order)
  ```bash
  psql -U $DB_USER -d $DB_NAME -f migrations/001_create_document_chunks.sql
  psql -U $DB_USER -d $DB_NAME -f migrations/002_add_documents_and_chunk_metadata.sql
  psql -U $DB_USER -d $DB_NAME -f migrations/003_add_document_content_hash.sql
  psql -U $DB_USER -d $DB_NAME -f migrations/004_add_document_source_url.sql
  ```
- **(Optional) Ingest sample data** (`data/makerverse.txt`, `data/quotation-workflow.txt`)
  ```bash
  npm run ingest
  ```

## How to Start

- **Start Backend** (runs on `http://localhost:3000`)
  ```bash
  npm run dev
  ```
- **Start Frontend** (runs on `http://localhost:5173`)
  ```bash
  cd frontend
  npm run dev
  ```
- **Health Check**
  ```bash
  curl http://localhost:3000/health
  ```

## How to Test & Check

- **Run unit tests (Jest)**
  ```bash
  npm test
  ```
- **Type-check**
  ```bash
  npm run type-check
  cd frontend && npm run type-check
  ```
- **Build for production**
  ```bash
  npm run build
  cd frontend && npm run build
  ```
- **Run RAG evaluation**
  ```bash
  npm run eval
  ```
