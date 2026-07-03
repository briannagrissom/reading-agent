// Reading Agent backend — Express + Claude Agent SDK.
// Contract: see src/searchTypes.ts (SearchResponse / Book / Article / MediaItem /
// SearchJobStarted / SearchStreamEvent / SearchError).
//
// Flow:
//   1. POST /api/search { topic } -> { jobId }  (responds immediately, work runs async)
//   2. GET  /api/search/:jobId/events -> Server-Sent Events stream of SearchStreamEvent

import express from 'express'
import { GoogleGenAI } from '@google/genai'

const PORT = 8787
const app = express()
app.use(express.json())

// ---------------------------------------------------------------------------
// Job store + SSE plumbing
// ---------------------------------------------------------------------------

const JOB_TTL_MS = 5 * 60 * 1000 // how long to keep a finished job's buffered events around
const HEARTBEAT_MS = 15 * 1000 // keep intermediary proxies (incl. Vite dev proxy) from idling out

/** @type {Map<string, { events: object[], done: boolean, listeners: Set<import('http').ServerResponse> }>} */
const jobs = new Map()

function createJob() {
  const jobId = crypto.randomUUID()
  jobs.set(jobId, { events: [], done: false, listeners: new Set() })
  return jobId
}

/** Push an event into a job's buffer and fan it out to every live SSE listener. */
function emitEvent(jobId, event) {
  const job = jobs.get(jobId)
  if (!job) return

  job.events.push(event)
  const payload = `data: ${JSON.stringify(event)}\n\n`
  for (const res of job.listeners) {
    try {
      res.write(payload)
    } catch {
      /* listener socket may have gone away between iterations; ignore */
    }
  }

  if (event.type === 'result' || event.type === 'error') {
    job.done = true
    for (const res of job.listeners) {
      try {
        if (res.__heartbeatTimer) clearInterval(res.__heartbeatTimer)
        res.end()
      } catch {
        /* ignore */
      }
    }
    job.listeners.clear()
    setTimeout(() => jobs.delete(jobId), JOB_TTL_MS)
  }
}

// ---------------------------------------------------------------------------
// Response cache (per normalized topic)
// ---------------------------------------------------------------------------

const CACHE_TTL_MS = 30 * 60 * 1000

/** @type {Map<string, { response: object, expiresAt: number }>} */
const responseCache = new Map()

function normalizeTopicKey(topic) {
  return topic.trim().toLowerCase()
}

// ---------------------------------------------------------------------------
// Step 1 — AI agent search
// ---------------------------------------------------------------------------

function buildPrompt(topic) {
  return `You are a reading-recommendation research agent. Research the topic "${topic}" using web search.

Find exactly 6 books, 6 online articles, 4 podcasts, and 4 videos that best match the topic.

Respond with STRICT JSON only — no markdown fences, no prose before or after — matching exactly this shape:
{
  "books": [
    {
      "title": "...",
      "author": "...",
      "blurb": "one sentence on why this book matches the topic",
      "freePdfUrl": "a legitimate free full-text PDF/ebook URL (e.g. archive.org, gutenberg.org, or an official author/publisher page) or null if the book is not freely available online — do NOT guess or fabricate URLs"
    }
  ],
  "articles": [
    {
      "title": "...",
      "source": "publication name, e.g. The Atlantic",
      "url": "link to the article",
      "summary": "2-3 sentence summary of the article",
      "paywalled": false,
      "imageUrl": "a representative image URL if one appeared in search results, else null"
    }
  ],
  "podcasts": [
    {
      "title": "...",
      "creator": "the podcast host or network, e.g. NPR",
      "platform": "e.g. Spotify, Apple Podcasts, NPR",
      "url": "link to listen",
      "summary": "2-3 sentence summary of what the podcast/episode covers",
      "imageUrl": "cover art URL if one appeared in search results, else null",
      "durationMinutes": 45
    }
  ],
  "videos": [
    {
      "title": "...",
      "creator": "the channel or creator name",
      "platform": "e.g. YouTube",
      "url": "link to watch",
      "summary": "2-3 sentence summary of what the video covers",
      "imageUrl": "thumbnail URL if one appeared in search results, else null",
      "durationMinutes": 12
    }
  ]
}

Rules:
- Exactly 6 books, 6 articles, 4 podcasts, and 4 videos.
- "paywalled" should reflect the site's known paywall policy (e.g. NYT, WSJ, FT, The Atlantic are typically paywalled; blogs, Wikipedia, most magazines' free tiers are not).
- Only include freePdfUrl values you actually saw or that are well-known legitimate sources (Project Gutenberg for public-domain works, archive.org, official free releases). Use null when unsure.
- For podcasts and videos, "durationMinutes" should be a number if the runtime is known/visible in search results, else null. "imageUrl" should be a real URL you saw, else null — do not fabricate.
- Output ONLY the JSON object.`
}

async function runAgentSearch(topic, jobId) {
  emitEvent(jobId, { type: 'progress', message: `🔎 Researching with Google Search...` })

  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
  const response = await ai.models.generateContent({
    model: process.env.AGENT_MODEL || 'gemini-2.5-pro',
    contents: buildPrompt(topic),
    config: {
      tools: [{ googleSearch: {} }]
    }
  })

  const resultText = response.text
  if (!resultText) throw new Error('Agent produced no result message')

  const start = resultText.indexOf('{')
  const end = resultText.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Agent output contained no JSON object')
  }
  const parsed = JSON.parse(resultText.slice(start, end + 1))
  if (!Array.isArray(parsed.books) || !Array.isArray(parsed.articles)) {
    throw new Error('Agent JSON missing "books" or "articles" arrays')
  }
  
  if (!Array.isArray(parsed.podcasts)) parsed.podcasts = []
  if (!Array.isArray(parsed.videos)) parsed.videos = []
  return parsed
}

// ---------------------------------------------------------------------------
// Step 2 — Enrichment (no API keys)
// ---------------------------------------------------------------------------

const FETCH_TIMEOUT_MS = 6000

async function fetchJson(url) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function enrichBook(book) {
  const title = String(book.title ?? '').trim()
  const author = String(book.author ?? '').trim()

  let coverUrl = null
  let rating = null
  let ratingsCount = null

  // Google Books
  const gbQuery = encodeURIComponent(`intitle:"${title}" inauthor:"${author}"`)
  const gb = await fetchJson(`https://www.googleapis.com/books/v1/volumes?q=${gbQuery}&maxResults=1`)
  const volumeInfo = gb?.items?.[0]?.volumeInfo
  if (volumeInfo) {
    const thumb = volumeInfo.imageLinks?.thumbnail
    if (thumb) coverUrl = thumb.replace(/^http:\/\//, 'https://')
    if (typeof volumeInfo.averageRating === 'number') rating = volumeInfo.averageRating
    if (typeof volumeInfo.ratingsCount === 'number') ratingsCount = volumeInfo.ratingsCount
  }

  // Open Library fallback. Note: ratings_average/ratings_count are only
  // returned when explicitly requested via `fields`. The structured
  // title=&author= search often ranks a coverless edition first, so fall
  // back to a general q= search if it comes up empty.
  if (!coverUrl || rating === null) {
    const fields = 'fields=cover_i,ratings_average,ratings_count'
    const urls = [
      `https://openlibrary.org/search.json?title=${encodeURIComponent(title)}&author=${encodeURIComponent(author)}&limit=1&${fields}`,
      `https://openlibrary.org/search.json?q=${encodeURIComponent(`${title} ${author}`)}&limit=1&${fields}`,
    ]
    for (const url of urls) {
      const doc = (await fetchJson(url))?.docs?.[0]
      if (doc) {
        if (!coverUrl && doc.cover_i) {
          coverUrl = `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`
        }
        if (rating === null && typeof doc.ratings_average === 'number') {
          rating = Math.round(doc.ratings_average * 100) / 100
          if (typeof doc.ratings_count === 'number') ratingsCount = doc.ratings_count
        }
      }
      if (coverUrl && rating !== null) break
    }
  }

  return {
    title,
    author,
    coverUrl,
    rating,
    ratingsCount,
    blurb: String(book.blurb ?? ''),
    amazonUrl: `https://www.amazon.com/s?k=${encodeURIComponent(`${title} ${author}`)}`,
    freePdfUrl: typeof book.freePdfUrl === 'string' && book.freePdfUrl ? book.freePdfUrl : null,
  }
}

function normalizeArticle(article) {
  return {
    title: String(article.title ?? ''),
    source: String(article.source ?? ''),
    url: String(article.url ?? ''),
    summary: String(article.summary ?? ''),
    paywalled: Boolean(article.paywalled),
    imageUrl: typeof article.imageUrl === 'string' && article.imageUrl ? article.imageUrl : null,
  }
}

function normalizeMediaItem(item) {
  return {
    title: String(item?.title ?? ''),
    creator: String(item?.creator ?? ''),
    platform: String(item?.platform ?? ''),
    url: String(item?.url ?? ''),
    summary: String(item?.summary ?? ''),
    imageUrl: typeof item?.imageUrl === 'string' && item.imageUrl ? item.imageUrl : null,
    durationMinutes: typeof item?.durationMinutes === 'number' ? item.durationMinutes : null,
  }
}

const YOUTUBE_HOSTNAMES = ['youtube.com', 'youtu.be']

/** For YouTube videos missing an imageUrl, fetch a thumbnail via the (keyless) oEmbed endpoint. */
async function enrichVideoThumbnail(video) {
  if (video.imageUrl) return video

  let hostname = ''
  try {
    hostname = new URL(video.url).hostname
  } catch {
    return video
  }
  if (!YOUTUBE_HOSTNAMES.some((h) => hostname === h || hostname.endsWith(`.${h}`))) return video

  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(video.url)}&format=json`
  const data = await fetchJson(oembedUrl)
  if (data?.thumbnail_url) {
    return { ...video, imageUrl: data.thumbnail_url }
  }
  return video
}

// ---------------------------------------------------------------------------
// Job pipeline
// ---------------------------------------------------------------------------

async function runJob(jobId, topic) {
  const cacheKey = normalizeTopicKey(topic)
  const cached = responseCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    emitEvent(jobId, { type: 'progress', message: '⚡ Loaded from cache…' })
    emitEvent(jobId, { type: 'result', data: { ...cached.response, cached: true } })
    return
  }

  try {
    console.log(`[search] topic: "${topic}" — starting agent search...`)
    const agentOutput = await runAgentSearch(topic, jobId)
    console.log(
      `[search] agent returned ${agentOutput.books.length} books, ${agentOutput.articles.length} articles, ` +
        `${agentOutput.podcasts.length} podcasts, ${agentOutput.videos.length} videos — enriching...`,
    )

    emitEvent(jobId, { type: 'progress', message: '🧮 Curating your shelf…' })

    emitEvent(jobId, { type: 'progress', message: '🖼️ Fetching covers & ratings…' })
    const settled = await Promise.allSettled(agentOutput.books.map((b) => enrichBook(b)))
    const books = settled.map((r, i) => {
      if (r.status === 'fulfilled') return r.value
      console.error('[enrich] book failed:', agentOutput.books[i]?.title, r.reason)
      const b = agentOutput.books[i] ?? {}
      const title = String(b.title ?? '')
      const author = String(b.author ?? '')
      return {
        title,
        author,
        coverUrl: null,
        rating: null,
        ratingsCount: null,
        blurb: String(b.blurb ?? ''),
        amazonUrl: `https://www.amazon.com/s?k=${encodeURIComponent(`${title} ${author}`)}`,
        freePdfUrl: typeof b.freePdfUrl === 'string' && b.freePdfUrl ? b.freePdfUrl : null,
      }
    })

    const articles = agentOutput.articles.map(normalizeArticle)
    const podcasts = agentOutput.podcasts.map(normalizeMediaItem)
    const videosRaw = agentOutput.videos.map(normalizeMediaItem)

    emitEvent(jobId, { type: 'progress', message: '🎬 Fetching video thumbnails…' })
    const videos = await Promise.all(videosRaw.map((v) => enrichVideoThumbnail(v)))

    const response = { topic, books, articles, podcasts, videos, cached: false }
    responseCache.set(cacheKey, { response, expiresAt: Date.now() + CACHE_TTL_MS })

    console.log('[search] done')
    emitEvent(jobId, { type: 'result', data: response })
  } catch (err) {
    console.error('[search] error:', err)
    emitEvent(jobId, { type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

app.get('/api/health', (_req, res) => {
  res.json({ ok: true })
})

app.post('/api/search', (req, res) => {
  const topic = req.body?.topic
  if (typeof topic !== 'string' || !topic.trim()) {
    return res.status(400).json({ error: 'Body must be JSON: { "topic": string }' })
  }
  const trimmedTopic = topic.trim()

  const jobId = createJob()
  res.json({ jobId })

  // Kick off the work asynchronously — the HTTP response above has already been sent.
  runJob(jobId, trimmedTopic).catch((err) => {
    // runJob already catches internally and emits an 'error' event; this is a last-resort
    // net in case something throws outside that try/catch (e.g. cache lookup itself).
    console.error('[job] unhandled error:', err)
    emitEvent(jobId, { type: 'error', message: err instanceof Error ? err.message : String(err) })
  })
})

app.get('/api/search/:jobId/events', (req, res) => {
  const { jobId } = req.params
  const job = jobs.get(jobId)
  if (!job) {
    return res.status(404).json({ error: 'Unknown jobId' })
  }

  // This is a long-lived streaming connection; don't let per-request timeouts kill it.
  req.setTimeout(0)
  res.setTimeout(0)

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
  res.flushHeaders()

  // Replay whatever already happened (covers late connects and reconnects).
  for (const event of job.events) {
    res.write(`data: ${JSON.stringify(event)}\n\n`)
  }

  if (job.done) {
    res.end()
    return
  }

  job.listeners.add(res)

  const heartbeat = setInterval(() => {
    try {
      res.write(': heartbeat\n\n')
    } catch {
      /* ignore — close handler will clean up */
    }
  }, HEARTBEAT_MS)
  res.__heartbeatTimer = heartbeat

  req.on('close', () => {
    clearInterval(heartbeat)
    job.listeners.delete(res)
  })
})

const server = app.listen(PORT, () => {
  console.log(`Reading Agent server listening on http://localhost:${PORT}`)
})

// Long-running agent searches / SSE streams must not be cut off by default HTTP timeouts.
server.requestTimeout = 0
server.headersTimeout = 0
server.keepAliveTimeout = 10 * 60 * 1000
