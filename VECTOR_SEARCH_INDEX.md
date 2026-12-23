# MongoDB Atlas Vector Search Index (`vector_index`)

Create this Atlas Vector Search index on the **`chunks`** collection in each database you use (for example, `pkos` for development and `pkos_prod` for production).

- **Collection:** `chunks`
- **Index Name:** `vector_index` (must match `$vectorSearch.index` in `embeddingSearchService.ts`)

## JSON Editor Definition

In MongoDB Atlas UI: **Atlas Search / Vector Search → Create Search Index → Atlas Vector Search (JSON Editor)**:

```json
{
  "fields": [
    {
      "type": "vector",
      "path": "embedding",
      "numDimensions": 384,
      "similarity": "cosine"
    },
    {
      "type": "filter",
      "path": "userId"
    },
    {
      "type": "filter",
      "path": "itemId"
    },
    {
      "type": "filter",
      "path": "embeddingVersion"
    }
  ]
}
```

### Field Notes
- `embedding`: `384` dimensions, `cosine` similarity (`bge-small-en-v1.5` — shared by local `Xenova/bge-small-en-v1.5` `q8` and Cloudflare Workers AI `@cf/baai/bge-small-en-v1.5` with `pooling: "cls"`).
- `userId`: mandatory tenant-isolation pre-filter.
- `itemId`: optional document-scope pre-filter.
- `embeddingVersion`: pre-filters compatible vector versions **before** candidate selection so incompatible or legacy embeddings cannot contaminate retrieval.

## Production Database (`pkos_prod`) Setup
1. Update `MONGODB_URI` in Render (keep your local `server/.env` pointing to `pkos`) to use `/pkos_prod?...`.
2. Let the server create standard collections/indexes on startup (or create `chunks` collection in Atlas UI first).
3. Create the `vector_index` above on `pkos_prod.chunks` and wait until **Status = `READY`** and **`queryable = true`**.
