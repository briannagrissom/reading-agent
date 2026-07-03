// Shared contract between the frontend and server/index.mjs.
//
// Flow:
//   1. POST /api/search { topic } -> SearchJobStarted { jobId }
//   2. GET  /api/search/:jobId/events   (Server-Sent Events, text/event-stream)
//        Each `data: <json>\n\n` line on the stream is a SearchStreamEvent.
//        The stream ends after a 'result' or 'error' event.

export interface Book {
  title: string
  author: string
  /** Cover image URL (Google Books / Open Library), or null if none found */
  coverUrl: string | null
  /** Average user rating 0-5, or null if unrated */
  rating: number | null
  ratingsCount: number | null
  /** One-sentence reason this book matches the topic */
  blurb: string
  /** Amazon link to buy the book */
  amazonUrl: string
  /** Direct link to a legitimate free PDF/ebook (e.g. archive.org, author site), or null if not freely available */
  freePdfUrl: string | null
}

export interface Article {
  title: string
  /** Publication / site name, e.g. "The Atlantic" */
  source: string
  /** Link to read the article online */
  url: string
  /** 2-3 sentence summary of the article */
  summary: string
  /** Whether the article is behind a paywall */
  paywalled: boolean
  /** Representative image URL, or null (frontend falls back to a favicon/placeholder) */
  imageUrl: string | null
}

/** A podcast episode/show or a video — shares one shape, rendered in separate sections. */
export interface MediaItem {
  title: string
  /** Podcast host/network, or video channel/creator name */
  creator: string
  /** e.g. "Spotify", "Apple Podcasts", "YouTube" */
  platform: string
  /** Link to listen/watch */
  url: string
  /** 2-3 sentence summary of what it covers */
  summary: string
  /** Thumbnail/cover art URL, or null (frontend falls back to a favicon/placeholder) */
  imageUrl: string | null
  /** Runtime in minutes, or null if unknown */
  durationMinutes: number | null
}

export interface SearchResponse {
  topic: string
  books: Book[]
  articles: Article[]
  podcasts: MediaItem[]
  videos: MediaItem[]
  /** true if this response was served from the server-side cache instead of a fresh agent run */
  cached: boolean
}

export interface SearchJobStarted {
  jobId: string
}

export type SearchStreamEvent =
  | { type: 'progress'; message: string }
  | { type: 'result'; data: SearchResponse }
  | { type: 'error'; message: string }

export interface SearchError {
  error: string
}
