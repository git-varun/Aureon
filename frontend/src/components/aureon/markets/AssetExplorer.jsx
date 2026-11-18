import {Link} from 'react-router-dom';
import s from './AssetExplorer.module.css';

const TYPES = {stocks:'Stocks', etf:'ETFs', funds:'Mutual funds', crypto:'Crypto', bonds:'Bonds', insurance:'Insurance', index:'Indices', commodity:'Commodities'};
const REGIONS = [['ALL','All regions'],['IN','India'],['US','United States'],['EU','Europe'],['AS','Asia']];
const SearchIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>;

export default function AssetExplorer({state, search, region, category, exchange, sector, page, sort, onSearch, onRegion, onCategory, onExchange, onSector, onPage, onSort, onReset, onRetry, formatPrice}) {
    const data = state.data;
    const rows = data?.items || [];
    const total = data?.total || 0;
    const pages = data?.total_pages || 1;
    const pageSize = data?.page_size || 10;
    const types = [...new Set(['stocks','etf','funds','crypto',...(data?.filters?.categories || [])])];
    const markets = [...new Set([...(data?.filters?.exchanges || []),...(exchange !== 'all' ? [exchange] : [])])];
    const sectors = [...new Set([...(data?.filters?.sectors || []),...(sector !== 'all' ? [sector] : [])])];
    const regionName = REGIONS.find(([code]) => code === region)?.[1] || region;
    const chips = [
        ...(region !== 'ALL' ? [{key:'region',label:regionName,clear:() => onRegion('ALL')}] : []),
        ...(search ? [{key:'search',label:`“${search}”`,clear:() => onSearch('')}] : []),
        ...(category !== 'all' ? [{key:'category',label:TYPES[category] || category,clear:() => onCategory('all')}] : []),
        ...(exchange !== 'all' ? [{key:'exchange',label:exchange,clear:() => onExchange('all')}] : []),
        ...(sector !== 'all' ? [{key:'sector',label:sector,clear:() => onSector('all')}] : []),
    ];
    const rangeStart = rows.length ? (page-1)*pageSize+1 : 0;
    const rangeEnd = rows.length ? rangeStart+rows.length-1 : 0;
    const sorted = key => sort.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none';
    const sortLabel = key => sort.key === key ? (sort.dir === 'asc' ? '↑' : '↓') : '↕';

    return <section id="asset-explorer" className={s.explorer} aria-labelledby="explorer-title" aria-busy={state.loading}>
        <header className={s.heading}>
            <div><div className={s.eyebrow}>Discover your next investment</div><h2 id="explorer-title">Asset Explorer <span className={s.count}>{state.loading ? '…' : total.toLocaleString()}</span></h2><p>Find an asset, compare its market data, then open it in Terminal.</p></div>
            <span className={s.scope}>Full asset catalog</span>
        </header>
        <div className={s.controls}>
            <div className={s.search}>
                <SearchIcon/>
                <input id="explorer-search" aria-label="Search asset catalog" placeholder="Search by name or ticker…" value={search} onChange={e => onSearch(e.target.value)} onKeyDown={e => {if(e.key === 'Escape'){onSearch('');e.currentTarget.blur();}}}/>
                {search && <button type="button" aria-label="Clear asset search" onClick={() => onSearch('')}>×</button>}
                <span className={s.keyHint}>Search</span>
            </div>
            <div className={s.tabs} aria-label="Asset types">
                <button type="button" aria-pressed={category === 'all'} onClick={() => onCategory('all')}>All assets</button>
                {types.map(type => <button key={type} type="button" aria-pressed={category === type} onClick={() => onCategory(type)}>{TYPES[type] || type}</button>)}
            </div>
            <div className={s.filters}>
                <label>Country / region<select aria-label="Filter by country or region" value={region} onChange={e => onRegion(e.target.value)}>{REGIONS.map(([code,label]) => <option key={code} value={code}>{label}</option>)}</select></label>
                <label>Exchange<select aria-label="Filter by market" value={exchange} onChange={e => onExchange(e.target.value)}><option value="all">All exchanges</option>{markets.filter(Boolean).map(market => <option key={market} value={market}>{market}</option>)}</select></label>
                <label>Sector<select aria-label="Filter by sector" value={sector} onChange={e => onSector(e.target.value)}><option value="all">All sectors</option>{sectors.filter(Boolean).map(value => <option key={value} value={value}>{value}</option>)}</select></label>
                <button type="button" className={s.reset} disabled={!chips.length} onClick={onReset}>Reset filters</button>
            </div>
        </div>
        <div className={s.resultsBar}>
            <div className={s.activeFilters}>{chips.length ? chips.map(chip => <button key={chip.key} type="button" onClick={chip.clear} aria-label={`Remove ${chip.label} filter`}>{chip.label}<span aria-hidden="true">×</span></button>) : <span>Browsing all regions and asset types</span>}</div>
            <label className={s.mobileSort}>Sort<select aria-label="Sort assets" value={`${sort.key}:${sort.dir}`} onChange={e => onSort(...e.target.value.split(':'))}><option value="sym:asc">Symbol A–Z</option><option value="sym:desc">Symbol Z–A</option><option value="price:desc">Price: high to low</option><option value="price:asc">Price: low to high</option></select></label>
            <span role="status" aria-live="polite">{state.loading ? 'Finding assets…' : state.error ? 'Results unavailable' : `${total.toLocaleString()} ${total === 1 ? 'asset' : 'assets'}`}</span>
        </div>
        {state.error ? <div className={s.empty} role="alert"><h3>We couldn’t load the catalog</h3><p>{state.error}</p><button type="button" onClick={onRetry}>Try again</button></div>
        : state.loading ? <div className={s.skeleton} aria-label="Loading asset results">{Array.from({length:5},(_,i) => <div key={i}><span/><span/><span/></div>)}</div>
        : !rows.length ? <div className={s.empty}><SearchIcon/><h3>No assets match these filters</h3><p>{search ? `Try another name or ticker, or broaden your filters.` : `Try another exchange, region or asset type.`}</p><button type="button" onClick={onReset}>Clear filters and explore all assets</button></div>
        : <div className={s.tableWrap}><table className={s.table} aria-label="Asset Explorer results"><thead><tr>
            <th scope="col" aria-sort={sorted('sym')}><button type="button" onClick={() => onSort('sym')}>Asset <span aria-hidden="true">{sortLabel('sym')}</span></button></th>
            <th scope="col" className={s.market}>Market / type</th>
            <th scope="col" aria-sort={sorted('price')} className={s.numeric}><button type="button" onClick={() => onSort('price')}>Price <span aria-hidden="true">{sortLabel('price')}</span></button></th>
            <th scope="col" className={s.numeric}>Day change</th>
            <th scope="col" className={`${s.numeric} ${s.cap}`}>Market cap</th>
            <th scope="col" className={s.open}><span className={s.srOnly}>Research</span></th>
        </tr></thead><tbody>{rows.map(asset => {
            const hasQuote = asset.price != null && Number.isFinite(Number(asset.price));
            const dated = asset.price_as_of && Number.isFinite(new Date(asset.price_as_of).getTime());
            const destination = '/terminal/' + encodeURIComponent(asset.sym);
            return <tr key={asset.sym}>
                <td className={s.asset}><Link className={`mkt-row ${s.assetLink}`} to={destination} state={{asset}}><span className={s.avatar} aria-hidden="true">{(asset.name || asset.sym).replace(/[^a-zA-Z0-9]/g,'').slice(0,2).toUpperCase()}</span><span className={s.identity}><strong title={asset.name || asset.sym}>{asset.name || asset.sym}</strong><span title={asset.sym}>{asset.sym}</span></span></Link></td>
                <td className={s.market}><span className={s.marketName}>{asset.ex || 'Not listed'}</span><span className={s.type}>{TYPES[asset.class] || asset.class || 'Asset'}</span></td>
                <td className={`${s.numeric} ${s.price}`}><strong>{hasQuote ? formatPrice(asset) : '—'}</strong><span className={hasQuote ? s.asOf : s.noQuote}>{hasQuote ? dated ? `${asset.quote_source || 'Observed'} · ${new Date(asset.price_as_of).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'})}` : 'Observation date unavailable' : 'No quote yet'}</span></td>
                <td className={`${s.numeric} ${s.change}`}><span className={asset.dayPct == null ? s.muted : asset.dayPct >= 0 ? s.positive : s.negative}>{asset.dayPct == null ? '—' : `${asset.dayPct >= 0 ? '+' : '−'}${(Math.abs(asset.dayPct)*100).toFixed(2)}%`}</span></td>
                <td className={`${s.numeric} ${s.cap}`}>{asset.mcap || '—'}</td>
                <td className={s.open}><Link to={destination} state={{asset}} aria-label={`Open ${asset.sym} in Terminal`}>Open <span aria-hidden="true">↗</span></Link></td>
            </tr>;
        })}</tbody></table></div>}
        <footer className={s.footer}>
            <div><strong>{state.loading ? 'Loading results' : `${rangeStart.toLocaleString()}–${rangeEnd.toLocaleString()} of ${total.toLocaleString()}`}</strong><span>10 per page · Quoted assets first · — unavailable</span></div>
            <nav className={s.pagination} aria-label="Asset results pages"><button type="button" disabled={page <= 1 || state.loading || !!state.error} onClick={() => onPage(page-1)}>← Previous</button><span>Page {page.toLocaleString()} of {pages.toLocaleString()}</span><button type="button" disabled={page >= pages || state.loading || !!state.error} onClick={() => onPage(page+1)}>Next →</button></nav>
        </footer>
    </section>;
}
