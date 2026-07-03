import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  Article,
  Book,
  MediaItem,
  SearchJobStarted,
  SearchResponse,
  SearchStreamEvent,
} from './searchTypes'

type Status =
  | { state: 'idle' }
  | { state: 'loading'; message: string }
  | { state: 'error'; message: string }
  | { state: 'done'; results: SearchResponse }

/* ---------- Reading list ---------- */

const STORAGE_KEY = 'reading-agent.list.v1'

type SavedBook = Book & { id: string; topic: string; savedAt: number }
type SavedArticle = Article & { id: string; topic: string; savedAt: number }
type SavedMedia = MediaItem & { id: string; topic: string; savedAt: number }

interface ReadingList {
  books: SavedBook[]
  articles: SavedArticle[]
  podcasts: SavedMedia[]
  videos: SavedMedia[]
}

const bookId = (b: Book) => `book:${b.title}::${b.author}`
const articleId = (a: Article) => `article:${a.url}`
const podcastId = (m: MediaItem) => `podcast:${m.url}`
const videoId = (m: MediaItem) => `video:${m.url}`

function loadList(): ReadingList {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { books: [], articles: [], podcasts: [], videos: [] }
    const parsed = JSON.parse(raw)
    return {
      books: Array.isArray(parsed.books) ? parsed.books : [],
      articles: Array.isArray(parsed.articles) ? parsed.articles : [],
      podcasts: Array.isArray(parsed.podcasts) ? parsed.podcasts : [],
      videos: Array.isArray(parsed.videos) ? parsed.videos : [],
    }
  } catch {
    return { books: [], articles: [], podcasts: [], videos: [] }
  }
}

function useReadingList() {
  const [list, setList] = useState<ReadingList>(loadList)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
    } catch {
      // storage full or unavailable — ignore, list just won't persist
    }
  }, [list])

  const savedIds = useMemo(() => {
    const s = new Set<string>()
    list.books.forEach((b) => s.add(b.id))
    list.articles.forEach((a) => s.add(a.id))
    list.podcasts.forEach((m) => s.add(m.id))
    list.videos.forEach((m) => s.add(m.id))
    return s
  }, [list])

  function toggleBook(book: Book, topic: string) {
    const id = bookId(book)
    setList((prev) =>
      prev.books.some((b) => b.id === id)
        ? { ...prev, books: prev.books.filter((b) => b.id !== id) }
        : { ...prev, books: [{ ...book, id, topic, savedAt: Date.now() }, ...prev.books] },
    )
  }

  function toggleArticle(article: Article, topic: string) {
    const id = articleId(article)
    setList((prev) =>
      prev.articles.some((a) => a.id === id)
        ? { ...prev, articles: prev.articles.filter((a) => a.id !== id) }
        : { ...prev, articles: [{ ...article, id, topic, savedAt: Date.now() }, ...prev.articles] },
    )
  }

  function toggleMedia(kind: 'podcast' | 'video', item: MediaItem, topic: string) {
    const id = kind === 'podcast' ? podcastId(item) : videoId(item)
    setList((prev) => {
      if (kind === 'podcast') {
        return prev.podcasts.some((m) => m.id === id)
          ? { ...prev, podcasts: prev.podcasts.filter((m) => m.id !== id) }
          : { ...prev, podcasts: [{ ...item, id, topic, savedAt: Date.now() }, ...prev.podcasts] }
      }
      return prev.videos.some((m) => m.id === id)
        ? { ...prev, videos: prev.videos.filter((m) => m.id !== id) }
        : { ...prev, videos: [{ ...item, id, topic, savedAt: Date.now() }, ...prev.videos] }
    })
  }

  const count = list.books.length + list.articles.length + list.podcasts.length + list.videos.length

  return { list, savedIds, toggleBook, toggleArticle, toggleMedia, count }
}

/* ---------- Stars ---------- */

function Stars({ rating, ratingsCount }: { rating: number | null; ratingsCount: number | null }) {
  if (rating === null) {
    return <div className="stars stars-empty">No ratings yet</div>
  }
  const pct = Math.max(0, Math.min(5, rating)) / 5 * 100
  return (
    <div className="stars" aria-label={`Rated ${rating} out of 5`}>
      <span className="stars-track" aria-hidden="true">
        <span className="stars-base">★★★★★</span>
        <span className="stars-fill" style={{ width: `${pct}%` }}>★★★★★</span>
      </span>
      <span className="stars-value">{rating.toFixed(1)}</span>
      {ratingsCount !== null && (
        <span className="stars-count">({ratingsCount.toLocaleString()} ratings)</span>
      )}
    </div>
  )
}

/* ---------- Save button ---------- */

function SaveButton({ saved, onClick }: { saved: boolean; onClick: () => void }) {
  return (
    <button
      className={`save-btn${saved ? ' save-btn-active' : ''}`}
      onClick={onClick}
      aria-pressed={saved}
      title={saved ? 'Remove from reading list' : 'Save to reading list'}
    >
      {saved ? '★ Saved' : '☆ Save'}
    </button>
  )
}

/* ---------- Book card ---------- */

function BookCard({
  book,
  saved,
  onToggleSave,
}: {
  book: Book
  saved: boolean
  onToggleSave: () => void
}) {
  const [coverFailed, setCoverFailed] = useState(false)
  const showCover = book.coverUrl !== null && !coverFailed

  return (
    <article className="card book-card">
      <div className="book-cover">
        <SaveButton saved={saved} onClick={onToggleSave} />
        {showCover ? (
          <img
            src={book.coverUrl!}
            alt={`Cover of ${book.title}`}
            loading="lazy"
            onError={() => setCoverFailed(true)}
          />
        ) : (
          <div className="cover-placeholder">
            <span>{book.title}</span>
          </div>
        )}
      </div>
      <div className="card-body">
        <h3 className="card-title">{book.title}</h3>
        <p className="book-author">by {book.author}</p>
        <Stars rating={book.rating} ratingsCount={book.ratingsCount} />
        <p className="card-text">{book.blurb}</p>
        <div className="card-actions">
          <a className="buy-btn" href={book.amazonUrl} target="_blank" rel="noopener noreferrer">
            Buy on Amazon
          </a>
          {book.freePdfUrl ? (
            <a className="pdf-link" href={book.freePdfUrl} target="_blank" rel="noopener noreferrer">
              📄 Free PDF available
            </a>
          ) : (
            <span className="pdf-none">Not available for free online</span>
          )}
        </div>
      </div>
    </article>
  )
}

/* ---------- Article card ---------- */

function faviconFallback(articleUrl: string): string {
  let hostname = ''
  try {
    hostname = new URL(articleUrl).hostname
  } catch {
    hostname = 'example.com'
  }
  return `https://www.google.com/s2/favicons?domain=${hostname}&sz=128`
}

function ArticleCard({
  article,
  saved,
  onToggleSave,
}: {
  article: Article
  saved: boolean
  onToggleSave: () => void
}) {
  const [imageFailed, setImageFailed] = useState(false)
  const useFallback = article.imageUrl === null || imageFailed

  return (
    <article className="card article-card">
      <div className={`article-thumb${useFallback ? ' article-thumb-fallback' : ''}`}>
        <SaveButton saved={saved} onClick={onToggleSave} />
        {useFallback ? (
          <img
            src={faviconFallback(article.url)}
            alt=""
            className="favicon-img"
            loading="lazy"
          />
        ) : (
          <img
            src={article.imageUrl!}
            alt=""
            loading="lazy"
            onError={() => setImageFailed(true)}
          />
        )}
      </div>
      <div className="card-body">
        <div className="article-meta">
          <span className="article-source">{article.source}</span>
          <span className={`badge ${article.paywalled ? 'badge-paywalled' : 'badge-free'}`}>
            {article.paywalled ? '🔒 Paywalled' : '🆓 Free to read'}
          </span>
        </div>
        <h3 className="card-title">{article.title}</h3>
        <p className="card-text">{article.summary}</p>
        <a className="read-link" href={article.url} target="_blank" rel="noopener noreferrer">
          Read article →
        </a>
      </div>
    </article>
  )
}

/* ---------- Media card (podcasts & videos) ---------- */

function MediaCard({
  item,
  kind,
  saved,
  onToggleSave,
}: {
  item: MediaItem
  kind: 'podcast' | 'video'
  saved: boolean
  onToggleSave: () => void
}) {
  const [imageFailed, setImageFailed] = useState(false)
  const useFallback = item.imageUrl === null || imageFailed
  const duration = item.durationMinutes !== null ? `${item.durationMinutes} min` : null

  return (
    <article className="card media-card">
      <div className={`media-thumb${useFallback ? ' media-thumb-fallback' : ''}`}>
        <SaveButton saved={saved} onClick={onToggleSave} />
        {useFallback ? (
          <img
            src={faviconFallback(item.url)}
            alt=""
            className="favicon-img"
            loading="lazy"
          />
        ) : (
          <img
            src={item.imageUrl!}
            alt=""
            loading="lazy"
            onError={() => setImageFailed(true)}
          />
        )}
      </div>
      <div className="card-body">
        <p className="media-meta">
          {item.creator} · {item.platform}
          {duration ? ` · ${duration}` : ''}
        </p>
        <h3 className="card-title">{item.title}</h3>
        <p className="card-text">{item.summary}</p>
        <a className="read-link" href={item.url} target="_blank" rel="noopener noreferrer">
          {kind === 'podcast' ? 'Listen →' : 'Watch →'}
        </a>
      </div>
    </article>
  )
}

/* ---------- Loading ---------- */

function LoadingState({ message }: { message: string }) {
  return (
    <div className="loading" role="status">
      <div className="loading-books" aria-hidden="true">
        <span className="loading-book" />
        <span className="loading-book" />
        <span className="loading-book" />
      </div>
      <p className="loading-message" key={message}>
        {message}
      </p>
      <p className="loading-hint">
        My agent is out browsing the web for you — this usually takes a minute or three.
      </p>
    </div>
  )
}

/* ---------- Filters & sort ---------- */

type MinRating = 'any' | '3' | '4' | '4.5'
type BookSort = 'match' | 'rating' | 'title'

function FiltersBar({
  freeOnly,
  onFreeOnlyChange,
  minRating,
  onMinRatingChange,
  sortBooks,
  onSortBooksChange,
}: {
  freeOnly: boolean
  onFreeOnlyChange: (v: boolean) => void
  minRating: MinRating
  onMinRatingChange: (v: MinRating) => void
  sortBooks: BookSort
  onSortBooksChange: (v: BookSort) => void
}) {
  return (
    <div className="filters-bar">
      <label className="filter-toggle">
        <input
          type="checkbox"
          checked={freeOnly}
          onChange={(e) => onFreeOnlyChange(e.target.checked)}
        />
        Free only
      </label>
      <label className="filter-field">
        Min rating
        <select
          value={minRating}
          onChange={(e) => onMinRatingChange(e.target.value as MinRating)}
        >
          <option value="any">Any</option>
          <option value="3">3★+</option>
          <option value="4">4★+</option>
          <option value="4.5">4.5★+</option>
        </select>
      </label>
      <label className="filter-field">
        Sort books by
        <select
          value={sortBooks}
          onChange={(e) => onSortBooksChange(e.target.value as BookSort)}
        >
          <option value="match">Best match</option>
          <option value="rating">Highest rated</option>
          <option value="title">Title A–Z</option>
        </select>
      </label>
    </div>
  )
}

/* ---------- Reading list view ---------- */

function ReadingListView({
  list,
  savedIds,
  onToggleBook,
  onToggleArticle,
  onToggleMedia,
  onClose,
}: {
  list: ReadingList
  savedIds: Set<string>
  onToggleBook: (book: Book, topic: string) => void
  onToggleArticle: (article: Article, topic: string) => void
  onToggleMedia: (kind: 'podcast' | 'video', item: MediaItem, topic: string) => void
  onClose: () => void
}) {
  const empty =
    list.books.length === 0 &&
    list.articles.length === 0 &&
    list.podcasts.length === 0 &&
    list.videos.length === 0

  return (
    <div className="results reading-list-view">
      <div className="list-view-head">
        <p className="results-topic">
          📑 My Reading List
          {!empty && (
            <span className="list-count-note">
              {' '}
              — {list.books.length} book{list.books.length === 1 ? '' : 's'}, {list.articles.length} article
              {list.articles.length === 1 ? '' : 's'}, {list.podcasts.length} podcast
              {list.podcasts.length === 1 ? '' : 's'}, {list.videos.length} video
              {list.videos.length === 1 ? '' : 's'}
            </span>
          )}
        </p>
        <button className="back-btn" onClick={onClose}>
          ← Back to search
        </button>
      </div>

      {empty ? (
        <div className="empty-list">
          <p className="empty-list-icon" aria-hidden="true">🔖</p>
          <p className="empty-list-title">Your reading list is empty.</p>
          <p className="empty-list-hint">
            Search a topic, then tap <strong>☆ Save</strong> on any book, article, podcast, or video to shelve it
            here. Your list stays in this browser.
          </p>
        </div>
      ) : (
        <>
          <section className="results-section">
            <h2 className="section-title">📚 Books</h2>
            {list.books.length === 0 ? (
              <p className="empty-note">No saved books yet.</p>
            ) : (
              <div className="grid books-grid">
                {list.books.map((book) => (
                  <BookCard
                    key={book.id}
                    book={book}
                    saved={savedIds.has(book.id)}
                    onToggleSave={() => onToggleBook(book, book.topic)}
                  />
                ))}
              </div>
            )}
          </section>

          <section className="results-section">
            <h2 className="section-title">📰 Articles</h2>
            {list.articles.length === 0 ? (
              <p className="empty-note">No saved articles yet.</p>
            ) : (
              <div className="grid articles-grid">
                {list.articles.map((article) => (
                  <ArticleCard
                    key={article.id}
                    article={article}
                    saved={savedIds.has(article.id)}
                    onToggleSave={() => onToggleArticle(article, article.topic)}
                  />
                ))}
              </div>
            )}
          </section>

          <section className="results-section">
            <h2 className="section-title">🎙️ Podcasts</h2>
            {list.podcasts.length === 0 ? (
              <p className="empty-note">No saved podcasts yet.</p>
            ) : (
              <div className="grid media-grid">
                {list.podcasts.map((podcast) => (
                  <MediaCard
                    key={podcast.id}
                    item={podcast}
                    kind="podcast"
                    saved={savedIds.has(podcast.id)}
                    onToggleSave={() => onToggleMedia('podcast', podcast, podcast.topic)}
                  />
                ))}
              </div>
            )}
          </section>

          <section className="results-section">
            <h2 className="section-title">🎬 Videos</h2>
            {list.videos.length === 0 ? (
              <p className="empty-note">No saved videos yet.</p>
            ) : (
              <div className="grid media-grid">
                {list.videos.map((video) => (
                  <MediaCard
                    key={video.id}
                    item={video}
                    kind="video"
                    saved={savedIds.has(video.id)}
                    onToggleSave={() => onToggleMedia('video', video, video.topic)}
                  />
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}

/* ---------- App ---------- */

export default function App() {
  const [topic, setTopic] = useState('')
  const [status, setStatus] = useState<Status>({ state: 'idle' })
  const [showList, setShowList] = useState(false)
  const requestSeq = useRef(0)
  const esRef = useRef<EventSource | null>(null)
  const { list, savedIds, toggleBook, toggleArticle, toggleMedia, count } = useReadingList()

  const [freeOnly, setFreeOnly] = useState(false)
  const [minRating, setMinRating] = useState<MinRating>('any')
  const [sortBooks, setSortBooks] = useState<BookSort>('match')

  const loading = status.state === 'loading'
  const activeTopic = status.state === 'done' ? status.results.topic : ''

  useEffect(() => {
    return () => {
      esRef.current?.close()
    }
  }, [])

  const filteredBooks = useMemo(() => {
    if (status.state !== 'done') return []
    let arr = status.results.books
    if (freeOnly) arr = arr.filter((b) => b.freePdfUrl !== null)
    if (minRating !== 'any') {
      const threshold = Number(minRating)
      arr = arr.filter((b) => b.rating !== null && b.rating >= threshold)
    }
    arr = [...arr]
    if (sortBooks === 'rating') {
      arr.sort((a, b) => {
        if (a.rating === null && b.rating === null) return 0
        if (a.rating === null) return 1
        if (b.rating === null) return -1
        return b.rating - a.rating
      })
    } else if (sortBooks === 'title') {
      arr.sort((a, b) => a.title.localeCompare(b.title))
    }
    return arr
  }, [status, freeOnly, minRating, sortBooks])

  const filteredArticles = useMemo(() => {
    if (status.state !== 'done') return []
    let arr = status.results.articles
    if (freeOnly) arr = arr.filter((a) => a.paywalled === false)
    return arr
  }, [status, freeOnly])

  async function runSearch() {
    const trimmed = topic.trim()
    if (!trimmed || loading) return

    const seq = ++requestSeq.current
    esRef.current?.close()
    esRef.current = null
    setShowList(false)
    setStatus({ state: 'loading', message: 'Starting search…' })

    try {
      const res = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: trimmed }),
      })

      let data: unknown = null
      try {
        data = await res.json()
      } catch {
        // non-JSON body; handled below
      }

      if (!res.ok) {
        const message =
          data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
            ? (data as { error: string }).error
            : `Search failed (status ${res.status})`
        throw new Error(message)
      }

      if (seq !== requestSeq.current) return

      const { jobId } = data as SearchJobStarted
      const es = new EventSource(`/api/search/${jobId}/events`)
      esRef.current = es
      let settled = false

      es.onmessage = (event) => {
        if (seq !== requestSeq.current) return

        let parsed: SearchStreamEvent
        try {
          parsed = JSON.parse(event.data) as SearchStreamEvent
        } catch {
          return
        }

        if (parsed.type === 'progress') {
          setStatus({ state: 'loading', message: parsed.message })
        } else if (parsed.type === 'result') {
          settled = true
          es.close()
          if (esRef.current === es) esRef.current = null
          setStatus({ state: 'done', results: parsed.data })
        } else if (parsed.type === 'error') {
          settled = true
          es.close()
          if (esRef.current === es) esRef.current = null
          setStatus({ state: 'error', message: parsed.message })
        }
      }

      es.onerror = () => {
        if (seq !== requestSeq.current || settled) return
        settled = true
        es.close()
        if (esRef.current === es) esRef.current = null
        setStatus({ state: 'error', message: 'Lost connection to the search stream. Please try again.' })
      }
    } catch (err) {
      if (seq !== requestSeq.current) return
      setStatus({
        state: 'error',
        message: err instanceof Error ? err.message : 'Something went wrong.',
      })
    }
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    void runSearch()
  }

  return (
    <div className="app">
      <nav className="topbar">
        <button
          className="brand-btn"
          onClick={() => setShowList(false)}
          aria-label="Reading Agent home"
        >
          <span aria-hidden="true">📖</span> Reading Agent
        </button>
        <button
          className={`list-toggle${showList ? ' list-toggle-active' : ''}`}
          onClick={() => setShowList((v) => !v)}
        >
          {showList ? 'Search' : 'My List'}
          {count > 0 && <span className="list-badge">{count}</span>}
        </button>
      </nav>

      {!showList && (
        <header className={`hero${status.state === 'done' ? ' hero-compact' : ''}`}>
          <div className="hero-glow" aria-hidden="true" />
          <h1 className="hero-title">
            <span className="hero-icon" aria-hidden="true">📖</span> Reading Agent
          </h1>
          <p className="hero-tagline">
            Tell me a topic — I&rsquo;ll find the books, articles, podcasts, and videos worth your time.
          </p>

          <form className="search-form" onSubmit={onSubmit}>
            <input
              className="search-input"
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. the fall of the Roman Empire, quantum computing, sourdough…"
              aria-label="Topic to research"
              disabled={loading}
              autoFocus
            />
            <button className="search-btn" type="submit" disabled={loading || !topic.trim()}>
              {loading ? 'Searching…' : 'Find my reading'}
            </button>
          </form>
        </header>
      )}

      <main className="content">
        {showList ? (
          <ReadingListView
            list={list}
            savedIds={savedIds}
            onToggleBook={toggleBook}
            onToggleArticle={toggleArticle}
            onToggleMedia={toggleMedia}
            onClose={() => setShowList(false)}
          />
        ) : (
          <>
            {status.state === 'loading' && <LoadingState message={status.message} />}

            {status.state === 'error' && (
              <div className="error-box" role="alert">
                <p className="error-title">The agent hit a snag.</p>
                <p className="error-message">{status.message}</p>
                <p className="error-hint">Give it another try — searches sometimes fail on the first attempt.</p>
                <button className="retry-btn" onClick={() => void runSearch()}>
                  Try again
                </button>
              </div>
            )}

            {status.state === 'done' && (
              <div className="results">
                <p className="results-topic">
                  Your reading list for <strong>{status.results.topic}</strong>
                  {status.results.cached && (
                    <span className="cache-note">⚡ instant — loaded from cache</span>
                  )}
                </p>

                <FiltersBar
                  freeOnly={freeOnly}
                  onFreeOnlyChange={setFreeOnly}
                  minRating={minRating}
                  onMinRatingChange={setMinRating}
                  sortBooks={sortBooks}
                  onSortBooksChange={setSortBooks}
                />

                <section className="results-section">
                  <h2 className="section-title">📚 Books</h2>
                  {status.results.books.length === 0 ? (
                    <p className="empty-note">No books found for this topic.</p>
                  ) : filteredBooks.length === 0 ? (
                    <p className="empty-note">No books match these filters — try loosening them.</p>
                  ) : (
                    <div className="grid books-grid">
                      {filteredBooks.map((book, i) => {
                        const id = bookId(book)
                        return (
                          <BookCard
                            key={`${book.title}-${i}`}
                            book={book}
                            saved={savedIds.has(id)}
                            onToggleSave={() => toggleBook(book, activeTopic)}
                          />
                        )
                      })}
                    </div>
                  )}
                </section>

                <section className="results-section">
                  <h2 className="section-title">📰 Articles</h2>
                  {status.results.articles.length === 0 ? (
                    <p className="empty-note">No articles found for this topic.</p>
                  ) : filteredArticles.length === 0 ? (
                    <p className="empty-note">No articles match these filters — try loosening them.</p>
                  ) : (
                    <div className="grid articles-grid">
                      {filteredArticles.map((article, i) => {
                        const id = articleId(article)
                        return (
                          <ArticleCard
                            key={`${article.url}-${i}`}
                            article={article}
                            saved={savedIds.has(id)}
                            onToggleSave={() => toggleArticle(article, activeTopic)}
                          />
                        )
                      })}
                    </div>
                  )}
                </section>

                <section className="results-section">
                  <h2 className="section-title">🎙️ Podcasts</h2>
                  {status.results.podcasts.length === 0 ? (
                    <p className="empty-note">No podcasts found for this topic.</p>
                  ) : (
                    <div className="grid media-grid">
                      {status.results.podcasts.map((podcast, i) => {
                        const id = podcastId(podcast)
                        return (
                          <MediaCard
                            key={`${podcast.url}-${i}`}
                            item={podcast}
                            kind="podcast"
                            saved={savedIds.has(id)}
                            onToggleSave={() => toggleMedia('podcast', podcast, activeTopic)}
                          />
                        )
                      })}
                    </div>
                  )}
                </section>

                <section className="results-section">
                  <h2 className="section-title">🎬 Videos</h2>
                  {status.results.videos.length === 0 ? (
                    <p className="empty-note">No videos found for this topic.</p>
                  ) : (
                    <div className="grid media-grid">
                      {status.results.videos.map((video, i) => {
                        const id = videoId(video)
                        return (
                          <MediaCard
                            key={`${video.url}-${i}`}
                            item={video}
                            kind="video"
                            saved={savedIds.has(id)}
                            onToggleSave={() => toggleMedia('video', video, activeTopic)}
                          />
                        )
                      })}
                    </div>
                  )}
                </section>
              </div>
            )}
          </>
        )}
      </main>

      <footer className="footer">
        <p>Reading Agent · an AI-curated reading list, built at a hackathon</p>
      </footer>
    </div>
  )
}
