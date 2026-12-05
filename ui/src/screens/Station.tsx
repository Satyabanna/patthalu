import { useEffect, useRef, useState } from 'react';
import { isArenaGame } from '@engine/arena/registry';
import { Artwork, CATALOG, GENRES, Genre, Listing, PATTHALU } from '../game/catalog';
import { VARIANT_INFO } from '../game/session';
import './station.css';

type View = 'discover' | 'rulebooks' | 'saved';
type Availability = 'all' | 'live' | 'preview';
type SymbolName = 'search' | 'book' | 'bookmark' | 'close' | 'play' | 'players' | 'grid';

const ICONS: Record<SymbolName, string> = {
  search: 'M21 21l-4.3-4.3M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
  book: 'M12 6c-3-3-6-3-9-2v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-3-1-6-1-9 2Zm0 0v14',
  bookmark: 'M6 4h12v16l-6-4-6 4z',
  close: 'm6 6 12 12M18 6 6 18',
  play: 'm9 5 11 7-11 7z',
  players: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4m-3-11a4 4 0 0 1 0 8M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  grid: 'M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z',
};

function Icon({ name }: { name: SymbolName }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>;
}

const ART: Record<Artwork, [string, string]> = {
  cards: ['♠', '♥'], chess: ['♞', '♜'], ludo: ['⚄', '⚂'],
  carrom: ['◉', '●'], pool: ['8', '●'], mafia: ['♟', '✦'], draw: ['✎', '✦'], quick: ['ϟ', '×'],
};

function Cover({ game }: { game: Listing }) {
  const photo = game.id === PATTHALU.id ? '/station/patthalu-hero.png' : `/station/covers/${game.id}.jpg`;
  const [failedPhoto, setFailedPhoto] = useState('');
  const [symbol, accent] = ART[game.artwork];
  return <div className="station-cover" data-art={game.artwork} data-game={game.id} aria-hidden="true">
    {failedPhoto !== photo ? <img className="station-cover__photo" src={photo} alt="" loading="lazy" decoding="async" onError={() => setFailedPhoto(photo)} /> : <>
      <span className="station-cover__accent">{accent}</span>
      <span className="station-cover__symbol">{game.symbol ?? symbol}</span>
    </>}
  </div>;
}

const VIEWS: ReadonlyArray<[View, string, SymbolName]> = [
  ['discover', 'Discover', 'grid'], ['rulebooks', 'Rulebooks', 'book'], ['saved', 'Saved', 'bookmark'],
];

const REFERENCES: Partial<Record<string, [string, string]>> = {
  chess: ['FIDE Laws of Chess', 'https://handbook.fide.com/chapter/e012023'],
  checkers: ['WCDF Rules of Draughts', 'https://wcdf.net/rules/rules_of_checkers_english.pdf'],
  'chowka-bara': ['Ancient Indian Boardgames archive', 'https://www.indiaboardgamesarchive.in/omekas/s/ancientindianboardgames/item/152'],
  pallanguzhi: ['Centre for Contemporary Folklore', 'https://centreforcontemporaryfolklore.org/2025/05/02/traditional-games-of-tamil-nadu/'],
  'tigers-and-goats': ['IIT Bombay D’source · Adu Puli Attam', 'https://www.dsource.in/resource/indian-games/board-games/adu-puli-attam'],
  navakankari: ['Ancient Indian Boardgames archive', 'https://indiaboardgamesarchive.in/omekas/s/ancientindianboardgames/item/55'],
};

const SAVED_KEY = 'gamez.station:saved';
const PAGE_SIZE = 12;
const KEYWORDS: Partial<Record<string, string>> = {
  'chowka-bara': 'Ashta Chamma Thaayam',
  'tigers-and-goats': 'Aadu Puli Attam',
  carrom: 'Carroms',
  pool: 'Poolball Billiards',
  mafia: 'Werewolf Social Deduction',
};

function normalizeSearch(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function readSaved(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function playUrl(id: string): string | undefined {
  if (id === PATTHALU.id) return '/patthalu';
  return isArenaGame(id) ? `/play/${id}` : undefined;
}

export function Rulebook({ game, onClose, showPlay = true }: { game: Listing; onClose: () => void; showPlay?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const url = playUrl(game.id);
  const reference = REFERENCES[game.id];
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  return (
    <dialog ref={dialog} className="station-dialog" aria-labelledby="station-rule-title" onClose={onClose} onClick={(event) => {
      if (event.target === event.currentTarget) dialog.current?.close();
    }}>
      <article className="station-rule">
        <header className="station-rule__top">
          <Cover game={game} />
          <div>
            <span className="station-label">{url ? 'Live game · Rulebook' : 'Preview game · Quick-start rulebook'}</span>
            <h2 id="station-rule-title">{game.name}</h2>
            <span className="station-rule__meta">{game.genre} · {game.players}</span>
          </div>
          <button type="button" className="station-icon-button" aria-label="Close rulebook" onClick={() => dialog.current?.close()}><Icon name="close" /></button>
        </header>
        <p className="station-rule__summary">{game.description}</p>
        <dl className="station-rule__steps">
          {['Setup', 'On your turn', 'How to win'].map((title, index) => (
            <div key={title}><dt>{title}</dt><dd>{game.rules[index]}</dd></div>
          ))}
        </dl>
        {reference && <a className="station-source" href={reference[1]} target="_blank" rel="noreferrer">{reference[0]}</a>}
        {game.id === PATTHALU.id && <>
          <h3>Patthalu games</h3>
          <div className="station-variants">
            {Object.entries(VARIANT_INFO).map(([id, variant]) => (
              <details key={id}>
                <summary>{variant.title}</summary>
                <ul>{variant.rules.map((rule) => <li key={rule}>{rule}</li>)}</ul>
              </details>
            ))}
          </div>
        </>}
        {showPlay && url && <a className="station-button station-button--primary" href={url}><Icon name="play" /> Play {game.name}</a>}
      </article>
    </dialog>
  );
}

export function Station() {
  const [view, setView] = useState<View>('discover');
  const [search, setSearch] = useState('');
  const [genre, setGenre] = useState<Genre | 'All games'>('All games');
  const [availability, setAvailability] = useState<Availability>('all');
  const [sort, setSort] = useState('featured');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<Listing | null>(null);
  const [saved, setSaved] = useState(readSaved);
  const query = normalizeSearch(search);
  const results = CATALOG.filter((game) => {
    const live = Boolean(playUrl(game.id));
    const text = normalizeSearch([game.name, game.genre, game.description, KEYWORDS[game.id], ...(game.id === PATTHALU.id ? Object.values(VARIANT_INFO).map((variant) => variant.title) : [])].join(' '));
    return (view !== 'saved' || saved.includes(game.id))
      && (genre === 'All games' || game.genre === genre)
      && (availability === 'all' || (availability === 'live') === live)
      && query.split(/\s+/).every((word) => text.includes(word));
  });
  if (sort !== 'featured') results.sort((a, b) => sort === 'az' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name));

  useEffect(() => {
    try { localStorage.setItem(SAVED_KEY, JSON.stringify(saved)); } catch { /* Saving is optional in private browsing. */ }
  }, [saved]);

  const clearFilters = () => {
    setSearch('');
    setGenre('All games');
    setAvailability('all');
    setSort('featured');
    setLimit(PAGE_SIZE);
  };
  const showView = (next: View) => {
    setView(next);
    clearFilters();
  };

  return (
    <div className="station">
      <header className="station-bar">
        <a className="station-wordmark" href="/" aria-label="gameZ.station home">
          <span className="station-mark" aria-hidden="true">Z</span>
          <span>gameZ<span className="station-wordmark__accent">.station</span></span>
        </a>
        <nav className="station-nav" aria-label="Game Station">
          {VIEWS.map(([id, title, icon]) => (
            <button key={id} type="button" aria-current={view === id ? 'page' : undefined} onClick={() => showView(id)}>
              <Icon name={icon} /> {title}{id === 'saved' && saved.length > 0 && <span className="station-nav__count">{saved.length}</span>}
            </button>
          ))}
        </nav>
        <label className="station-search">
          <Icon name="search" />
          <input type="search" aria-label="Search games" placeholder="Search games" value={search} onChange={(event) => {
            setSearch(event.target.value);
            setLimit(PAGE_SIZE);
          }} />
        </label>
      </header>

      <main className="station-main">
        {view === 'discover' && !query && <section className="station-hero" aria-labelledby="station-featured">
          <div className="station-hero__content">
            <span className="station-live"><span /> Play now</span>
            <h1 id="station-featured">Patthalu</h1>
            <p>Four card games. One table for your friends.</p>
            <div className="station-hero__actions">
              <a className="station-button station-button--primary" href="/patthalu"><Icon name="play" /> Play Patthalu</a>
              <button type="button" className="station-button station-button--secondary" onClick={() => setSelected(PATTHALU)}><Icon name="book" /> Rulebook</button>
            </div>
          </div>
        </section>}
        <section className="station-catalog" aria-labelledby="station-catalog-title">
          <div className="station-catalog__header">
            <div>
              {view === 'discover' ? <h2 id="station-catalog-title">Game library</h2> : <h1 id="station-catalog-title">{view === 'rulebooks' ? 'Rulebooks' : 'Saved games'}</h1>}
              <p role="status">{results.length} {results.length === 1 ? 'game' : 'games'}{query && ` matching “${search.trim()}”`}</p>
            </div>
            <div className="station-selects">
              <select aria-label="Filter by availability" value={availability} onChange={(event) => {
                setAvailability(event.target.value as Availability);
                setLimit(PAGE_SIZE);
              }}>
                <option value="all">All availability</option>
                <option value="live">Playable now</option>
                <option value="preview">Coming soon</option>
              </select>
              <select aria-label="Sort games" value={sort} onChange={(event) => {
                setSort(event.target.value);
                setLimit(PAGE_SIZE);
              }}>
                <option value="featured">Featured first</option>
                <option value="az">Name A–Z</option>
                <option value="za">Name Z–A</option>
              </select>
            </div>
          </div>
          <div className="station-filters" aria-label="Game categories">
            {(['All games', ...GENRES] as const).map((item) => (
              <button key={item} type="button" aria-pressed={genre === item} onClick={() => {
                setGenre(item);
                setLimit(PAGE_SIZE);
              }}>{item}</button>
            ))}
          </div>
          {results.length > 0 ? <>
            <div className="station-grid">
              {results.slice(0, limit).map((game) => {
                const url = playUrl(game.id);
                const bookmarked = saved.includes(game.id);
                return (
                  <article className="station-tile" key={game.id}>
                    <button type="button" className="station-tile__cover" aria-label={`Read ${game.name} rulebook`} onClick={() => setSelected(game)}><Cover game={game} /></button>
                    <button type="button" className="station-icon-button station-tile__save" aria-label={`${bookmarked ? 'Remove saved' : 'Save'} ${game.name}`} aria-pressed={bookmarked} onClick={() => {
                      setSaved((items) => bookmarked ? items.filter((id) => id !== game.id) : [...items, game.id]);
                    }}><Icon name="bookmark" /></button>
                    <div className="station-tile__body">
                      <div className="station-tile__eyebrow"><span>{game.genre}</span><span data-live={Boolean(url)}>{url ? 'Live' : 'Coming soon'}</span></div>
                      <h3><button type="button" onClick={() => setSelected(game)}>{game.name}</button></h3>
                      <p>{game.description}</p>
                      <div className="station-tile__footer">
                        <span><Icon name="players" /> {game.players}</span>
                        {url && view !== 'rulebooks'
                          ? <a href={url} aria-label={`Play ${game.name}`}>Play</a>
                          : <button type="button" onClick={() => setSelected(game)}><Icon name="book" /> Rules</button>}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
            {results.length > limit && <button className="station-button station-button--secondary station-more" type="button" onClick={() => setLimit((count) => count + PAGE_SIZE)}>Show more games</button>}
          </> : (
            <div className="station-empty">
              <Icon name={view === 'saved' && saved.length === 0 ? 'bookmark' : 'search'} />
              <h3>{view === 'saved' && saved.length === 0 ? 'No saved games yet' : 'No matching games'}</h3>
              {view === 'saved' && saved.length === 0
                ? <button type="button" className="station-button station-button--secondary" onClick={() => showView('discover')}>Discover games</button>
                : <button type="button" className="station-button station-button--secondary" onClick={clearFilters}>Clear filters</button>}
            </div>
          )}
        </section>
      </main>
      {selected && <Rulebook game={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
