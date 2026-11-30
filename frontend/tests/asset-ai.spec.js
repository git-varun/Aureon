import {test, expect} from '@playwright/test';
const portfolioId = 'b1000000-0000-4000-8000-000000000001';
const analysis = {take: 'Fixture analysis: price is 100 USD; earnings coverage is incomplete.', recommended_action: null, confidence: null, missing_data: ['fundamentals.eps:missing'], evidence_refs: ['price'], generation_id: 'b1000000-0000-4000-8000-000000000002', generated_at: '2026-11-16T08:00:00.000Z', model: 'fixture'};

async function fixture(page, fail = false) {
    const state = {posts: 0, reads: 0, polls: 0, started: false, saved: false, refreshed: false, quoteReads: 0};
    await page.addInitScript(id => {localStorage.setItem('aureon.onboarded', 'true'); localStorage.setItem('active_portfolio_id', id);}, portfolioId);
    const fundamentals = () => ({eps: state.refreshed ? 8 : null, pe_ratio: null, provider: 'fixture', coverage: {eps: {state: state.refreshed ? 'available' : 'missing', source: state.refreshed ? 'fixture' : null, retrieved_at: state.refreshed ? '2026-11-16T09:00:00Z' : null}}});
    await page.route('**/api/v1/**', async route => {
        const request = route.request(), path = new URL(request.url()).pathname.replace('/api/v1', '');
        let body = [];
        if (path === '/portfolio/portfolios') body = [{id: portfolioId, name: 'Test portfolio'}];
        else if (path === '/users/me') body = {first_name: 'Test', preferences: {}};
        else if (path.endsWith('/snapshot')) body = {market_value: 0, total_return: 0, realized_pnl: null, cash_balance: null};
        else if (path === '/market/fx-rates') body = {base: 'INR', rates: {INR: 1, USD: 0.012}, source: 'test'};
        else if (path === '/config/allocation_targets') body = {};
        else if (path.endsWith('/logs')) body = {logs: []};
        else if (path === '/aureon/assets/AAPL') body = {ticker: 'AAPL', name: 'Apple', class: 'stocks', currency: 'USD', currentPrice: state.refreshed ? 110 : 100};
        else if (path === '/assets/AAPL/quote') { state.quoteReads++; body = {price: state.refreshed ? 110 : 100, last_price: state.refreshed ? 110 : 100}; }
        else if (path === '/assets/AAPL/fundamentals') body = fundamentals();
        else if (path === '/assets/AAPL/refresh') {state.refreshed = true; body = {fundamentals: fundamentals(), steps: {quote: {status: 'updated'}, fundamentals: {status: 'updated'}, history: {status: 'updated'}, news: {status: 'no_new_articles'}}};}
        else if (path === '/assets/AAPL/technicals') body = {rsi: 50, macd: 1, sample_size: 90};
        else if (path === '/assets/AAPL/analyst-signals') body = {};
        else if (path === '/signals/AAPL') body = {signal_type: 'HOLD', rsi_14: 50};
        else if (path === '/analytics/ai/single/AAPL') {
            if (request.method() === 'POST') {state.posts++; state.started = true; body = {status: 'queued', job_id: 'fixture-job', data: null};}
            else {
                state.reads++;
                if (state.started && !state.saved) {
                    state.polls++;
                    if (state.polls >= 2) state.saved = !fail;
                    body = fail ? {status: 'failed', data: null, error: 'Claude usage limit reached'} : state.saved ? {status: 'completed', data: analysis, history: [analysis]} : {status: 'running', data: null};
                } else body = state.saved ? {status: 'completed', data: analysis, history: [analysis]} : {status: 'empty', data: null, history: []};
            }
        }
        await route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify(body)});
    });
    return state;
}

test('one click renders the saved answer and reloading never generates', async ({page}) => {
    const state = await fixture(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/assets/AAPL');
    const panel = page.locator('#section-ai');
    await expect(panel.getByText('No saved analysis yet.', {exact: false})).toBeVisible();
    expect(state.posts).toBe(0);
    await panel.getByRole('button', {name: 'Run AI analysis', exact: true}).click();
    await expect(panel.getByText(analysis.take, {exact: true})).toBeVisible();
    expect(state.posts).toBe(1);
    await page.reload();
    await expect(page.locator('#section-ai').getByText(analysis.take, {exact: true})).toBeVisible();
    expect(state.posts).toBe(1);
    expect(errors).toEqual([]);
});

test('data refresh updates missing fundamentals and reloads quote sections', async ({page}) => {
    const state = await fixture(page);
    await page.goto('/assets/AAPL');
    const panel = page.locator('#section-fundamentals');
    await expect(panel.getByRole('button', {name: 'Refresh missing data'})).toBeVisible();
    const prior = state.quoteReads;
    await panel.getByRole('button', {name: 'Refresh missing data'}).click();
    await expect(panel.getByText('8.00', {exact: true})).toBeVisible();
    await expect.poll(() => state.quoteReads).toBeGreaterThan(prior);
    expect(state.posts).toBe(0);
});

test('an AI failure stays visible and permits retry', async ({page}) => {
    await fixture(page, true);
    await page.goto('/assets/AAPL');
    const panel = page.locator('#section-ai');
    await panel.getByRole('button', {name: 'Run AI analysis', exact: true}).click();
    await expect(panel.getByRole('alert')).toHaveText('Claude usage limit reached');
    await expect(panel.getByRole('button', {name: 'Run AI analysis', exact: true})).toBeEnabled();
});

test('holding navigation retains the exchange identity', async ({page}) => {
    await fixture(page);
    await page.route('**/api/v1/portfolio/portfolios/*/positions', route => route.fulfill({json: [{id: 'holding', symbol: 'RELIANCE.NS', quantity: 10, avg_buy_price: 90, price: 100, currency: 'INR', wallet: 'spot', price_source: 'market'}]}));
    await page.goto('/dashboard');
    const holding = page.getByRole('button').filter({hasText: 'RELIANCE.NS'}).first();
    await expect(holding).toBeVisible();
    await holding.click();
    await expect(page).toHaveURL(/assets\/RELIANCE\.NS$/);
});

async function installTerminalCatalog(page) {
    await fixture(page);
    const state={searches:0};
    const asset=(sym)=>({sym,name:`${sym} fixture`,ex:'NASDAQ',region:'US',class:'stocks',sector:'Technology',price:100,dayPct:null,currency:'USD'});
    await page.route('**/api/v1/market/**',async route=>{
        const url=new URL(route.request().url());
        if(url.pathname.endsWith('/universe'))return route.fulfill({json:{items:[asset('AAPL')],total:55000,page:1,page_size:10,total_pages:5500,filters:{}}});
        if(url.pathname.endsWith('/indices'))return route.fulfill({json:[]});
        if(url.pathname.endsWith('/search')){state.searches++;return route.fulfill({json:[asset('MSFT')]});}
        return route.fallback();
    });
    return state;
}

test('terminal deep links resolve outside the warm page without a search request storm',async({page})=>{
    const state=await installTerminalCatalog(page);
    await page.goto('/terminal/MSFT');
    await expect(page.getByRole('button',{name:'Candle',exact:true})).toBeVisible();
    await expect(page.getByText('55,000 catalog symbols')).toBeVisible();
    await page.waitForTimeout(1200);
    expect(state.searches).toBeLessThanOrEqual(2);
});

test('terminal uses full-catalog results and keeps the selected context in the URL',async({page})=>{
    await installTerminalCatalog(page);
    await page.goto('/terminal');
    await page.getByPlaceholder('Search symbol or company name…').fill('MSFT');
    await page.getByRole('button',{name:/^MSFT fixture MSFT/}).click();
    await expect(page).toHaveURL(/\/terminal\/MSFT$/);
    await expect(page.getByRole('button',{name:'Candle',exact:true})).toBeVisible();
});


test('shared chat renders Markdown and ignores raw HTML in saved answers', async ({page}) => {
    await fixture(page);
    await page.addInitScript(() => sessionStorage.setItem('aureon-research-chat-v1', JSON.stringify({shared:[{
        question:'What is missing?', context:'signal:AAPL',
        answer:'**Data gaps**\n\n- News is unavailable.\n- Volume is `12345`.\n\n<script>window.chatInjected = true</script>'
    }]})));
    await page.goto('/assets/AAPL');
    await page.getByRole('button', {name:'Ask Aureon', exact:true}).click();
    const answer = page.getByTestId('aureon-answer');
    await expect(answer.locator('strong')).toHaveText('Data gaps');
    await expect(answer.locator('li')).toHaveCount(2);
    await expect(answer.locator('code')).toHaveText('12345');
    await expect(answer.locator('script')).toHaveCount(0);
    expect(await page.evaluate(() => window.chatInjected)).toBeUndefined();
    await expect(answer).not.toContainText('**');
});


test('empty dashboard prioritizes setup and retains a working import path', async ({page}) => {
    await fixture(page);
    await page.goto('/dashboard');
    await expect(page.getByRole('heading',{name:'Start your portfolio'})).toBeVisible();
    await expect(page.getByText('Health data unavailable',{exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Watchlist',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Import holdings',exact:true}).click();
    await expect(page).toHaveURL(/settings#import-data$/);
    await page.getByRole('button',{name:'History',exact:true}).press('Enter');
    await expect(page).toHaveURL(/settings#job-history$/);
    await expect(page.getByRole('heading',{name:'Run History',exact:true})).toBeVisible();
    await page.setViewportSize({width:390,height:844});
    await page.getByRole('button',{name:'Decisions',exact:true}).click();
    await expect(page).toHaveURL(/decisions$/);
});


test('asset header uses the quote panel snapshot and failed periods never show an old chart', async ({page}) => {
    await fixture(page);
    await page.addInitScript(()=>localStorage.setItem('aureon.currency','USD'));
    await page.route('**/api/v1/assets/AAPL/quote',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({price:125,last_price:125,open:120,currency:'USD',source:'fixture',last_updated:'2026-11-17T10:00:00Z'})}));
    await page.route('**/api/v1/assets/AAPL/chart?**',route=>{
        const days=new URL(route.request().url()).searchParams.get('days');
        return route.fulfill({status:days==='7'?503:200,contentType:'application/json',body:JSON.stringify(days==='7'?{detail:'Provider unavailable'}:[{time:1794816000,close:100},{time:1794902400,close:125}])});
    });
    await page.goto('/assets/AAPL');
    await expect(page.getByTestId('asset-current-price')).toHaveText('$125.00');
    await expect(page.locator('#section-quote')).toContainText('$120.00');
    await expect(page.getByText(/Latest chart observation:/)).toBeVisible();
    await page.getByRole('button',{name:'1W',exact:true}).click();
    await expect(page.getByRole('button',{name:'Retry chart',exact:true})).toBeVisible();
    await expect(page.getByText(/Latest chart observation:/)).toHaveCount(0);
});


test('empty dashboard keeps AI research accessible on mobile without horizontal overflow',async({page})=>{
    await page.setViewportSize({width:390,height:844});
    await fixture(page);
    await page.goto('/dashboard');
    await expect(page.getByRole('heading',{name:'Start your portfolio',exact:true})).toBeVisible();
    await expect(page.getByText('No holdings added',{exact:true})).toBeVisible();
    await expect(page.getByRole('heading',{name:'What you can add',exact:true})).toBeVisible();
    const dimensions=await page.locator('.aureon-app').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));
    expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width+1);
    const searchBox=await page.getByRole('textbox',{name:'Search all assets'}).boundingBox();
    expect(searchBox.width).toBeGreaterThan(200);
    const runButton=await page.getByRole('button',{name:'Run',exact:true}).boundingBox();
    expect(runButton.x+runButton.width).toBeLessThanOrEqual(390);
    await page.getByRole('button',{name:'Open research chat',exact:true}).click();
    await expect(page.getByRole('textbox',{name:'Question for Aureon'})).toBeVisible();
    await page.getByRole('textbox',{name:'Question for Aureon'}).press('Escape');
    await expect(page.getByRole('textbox',{name:'Question for Aureon'})).toHaveCount(0);
});

test('market coverage keeps source dates and worker status available behind one disclosure',async({page})=>{
    await fixture(page);
    let refreshes=0;
    await page.route('**/api/v1/market/context?**',route=>route.fulfill({json:{quoted_assets:12,recent_quotes:9,stale_quotes:3,last_observation:'2026-11-18T08:00:00Z',sources:['fixture-source'],disclosure:'Stored observations only.'}}));
    await page.route('**/api/v1/market/status',route=>route.fulfill({json:{queues:[{name:'q_ai_analysis',workers:1,active:0,waiting:0}]}}));
    await page.route('**/api/v1/market/refresh',route=>{refreshes++;return route.fulfill({json:{status:'queued'}});});
    await page.goto('/markets');
    const coverage=page.getByRole('region',{name:'Market data coverage'});
    await expect(coverage.getByText('12',{exact:true})).toBeVisible();
    await expect(coverage.getByText('fixture-source',{exact:false})).toBeHidden();
    await coverage.getByText('Data sources and service status',{exact:true}).click();
    await expect(coverage.getByText('fixture-source',{exact:false})).toBeVisible();
    await expect(coverage).toContainText('AI analysis');
    expect(refreshes).toBe(0);
});

test('populated mobile dashboard preserves chart ranges, valuation history and research activity',async({page})=>{
    await page.setViewportSize({width:390,height:844});
    await fixture(page);
    await page.route('**/api/v1/portfolio/portfolios/*/positions',route=>route.fulfill({json:[{id:'position',symbol:'AAPL',quantity:2,avg_buy_price:90,price:125,price_source:'market',currency:'USD',wallet:'spot'}]}));
    await page.route('**/api/v1/portfolio/portfolios/*/history?**',route=>route.fulfill({json:{snapshots:[{ts:'2026-10-01',value:20000},{ts:'2026-11-18',value:25000}]}}));
    await page.goto('/dashboard');
    const ranges=page.getByRole('group',{name:'Portfolio chart range'});
    await expect(ranges.getByRole('button',{name:'1M',exact:true})).toBeVisible();
    await ranges.getByRole('button',{name:'1M',exact:true}).click();
    await expect(ranges.getByRole('button',{name:'1M',exact:true})).toHaveAttribute('aria-pressed','true');
    const progress=page.getByRole('button',{name:/Portfolio progress/});
    await progress.click();
    await expect(progress).toHaveAttribute('aria-expanded','true');
    await expect(page.getByText('Based on 2 recorded valuations.',{exact:true})).toBeVisible();
    await expect(page.getByRole('heading',{name:'Research activity',exact:true})).toBeVisible();
    const box=await progress.boundingBox();expect(box.x+box.width).toBeLessThanOrEqual(390);
});

test('portfolio cost and unrealized P&L use current holdings rather than an older snapshot', async ({page}) => {
    await fixture(page);
    await page.addInitScript(()=>localStorage.setItem('aureon.currency','USD'));
    await page.route('**/api/v1/portfolio/portfolios/*/positions',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([{id:'fixture-position',symbol:'AAPL',quantity:2,avg_buy_price:90,price:125,price_source:'market',currency:'USD',wallet:'spot'}])}));
    await page.route('**/api/v1/portfolio/portfolios/*/snapshot',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({market_value:1,total_return:-999,realized_pnl:0,cash_balance:null})}));
    await page.goto('/portfolio');
    await expect(page.getByText('$180',{exact:true}).first()).toBeVisible();
    await expect(page.getByText('$70',{exact:true}).first()).toBeVisible();
    await expect(page.getByText('$250',{exact:true}).first()).toBeVisible();
});


test('Terminal watchlists use UUIDs, confirm membership, survive reload and expose failed saves', async ({page}) => {
    await installTerminalCatalog(page);
    const first='ee000000-0000-4000-8000-000000000001',second='ee000000-0000-4000-8000-000000000002';
    const lists=[{id:first,name:'Existing research',symbols:[]}];
    const ids=[];let fail=false;
    await page.route('**/api/v1/watchlist/**',async route=>{
        const req=route.request(),path=new URL(req.url()).pathname;
        if(path.endsWith('/watchlist/')) {
            if(req.method()==='POST'){const list={id:second,name:req.postDataJSON().name,symbols:[]};lists.push(list);return route.fulfill({json:list});}
            return route.fulfill({json:lists});
        }
        const match=path.match(/watchlist\/([^/]+)\/symbols(?:\/([^/]+))?$/);
        if(!match)return route.fallback();
        ids.push(match[1]);const list=lists.find(l=>l.id===match[1]);
        if(!list)return route.fulfill({status:422,json:{detail:'Invalid watchlist UUID'}});
        if(fail){fail=false;return route.fulfill({status:503,json:{detail:'Watchlist save unavailable'}});}
        if(req.method()==='DELETE')list.symbols=list.symbols.filter(s=>s.symbol!==decodeURIComponent(match[2]));
        else list.symbols.push({symbol:req.postDataJSON().symbol});
        return route.fulfill({json:list});
    });
    await page.goto('/terminal/AAPL');
    await page.getByRole('button',{name:'Add to watchlist',exact:true}).click();
    let dialog=page.getByRole('dialog',{name:'Watchlists for AAPL'});
    await dialog.getByLabel('New watchlist name').fill('Index research');
    await dialog.getByRole('button',{name:'Create list & add asset',exact:true}).click();
    await expect(dialog.getByRole('checkbox',{name:/Index research/})).toBeChecked();
    await dialog.getByRole('button',{name:'Close watchlists'}).click();
    await expect(page.getByText('Saved in Index research',{exact:true})).toBeVisible();
    await page.reload();
    await expect(page.getByText('Saved in Index research',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Manage watchlists',exact:true}).click();
    dialog=page.getByRole('dialog',{name:'Watchlists for AAPL'});
    fail=true;
    await dialog.getByRole('checkbox',{name:/Existing research/}).click();
    await expect(dialog.getByRole('alert')).toContainText('Watchlist save unavailable');
    await expect(dialog.getByRole('checkbox',{name:/Existing research/})).not.toBeChecked();
    await dialog.getByRole('checkbox',{name:/Existing research/}).click();
    await expect(dialog.getByRole('checkbox',{name:/Existing research/})).toBeChecked();
    await dialog.getByRole('checkbox',{name:/Index research/}).click();
    await expect(dialog.getByRole('checkbox',{name:/Index research/})).not.toBeChecked();
    await dialog.getByRole('button',{name:'Close watchlists'}).press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(page.getByText('Saved in Existing research',{exact:true})).toBeVisible();
    expect(ids.every(id=>[first,second].includes(id))).toBe(true);
});

test('Terminal shows calculated indicators from the technical endpoint without generating AI', async ({page}) => {
    await installTerminalCatalog(page);
    let aiPosts=0;page.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/analytics/ai/'))aiPosts++;});
    await page.route('**/api/v1/assets/AAPL/technicals',route=>route.fulfill({json:{rsi:48.5,macd:2,macd_signal:1.5,macd_histogram:.5,sma_20:101,sma_50:null,sma_200:null,ema_20:102,atr:2.3,volatility:.02,bollinger:{lower:95,middle:100,upper:105},sample_size:30,as_of:'2026-11-18T09:00:00Z',unavailable:{sma_50:'Needs 50 daily closes; 30 available',sma_200:'Needs 200 daily closes; 30 available'}}}));
    await page.goto('/terminal/AAPL');
    const panel=page.getByRole('region',{name:'Calculated technical indicators'});
    await expect(panel).toContainText('48.5');
    await expect(panel).toContainText('MACD histogram');
    await expect(panel).toContainText('2.3');
    await expect(panel).toContainText('Needs 200 daily closes; 30 available');
    expect(aiPosts).toBe(0);
});


test('saving a Massive key updates the row in place and never crashes Connections', async ({page}) => {
    await fixture(page);
    const provider={provider_name:'polygon',display_name:'Massive',provider_type:'price',enabled:false,key_names:['api_key'],keys_status:{api_key:false},keys_health:{api_key:'not_set'},config:{},status:'ACTIVE',capabilities:['PRICE'],priority:25};
    let providerReads=0,healthChecks=0,failSave=false;
    await page.route('**/api/v1/config/providers**',async route=>{
        const path=new URL(route.request().url()).pathname;
        if(path.endsWith('/providers')){providerReads++;return route.fulfill({json:{providers:[provider]}});}
        if(path.endsWith('/health-check')){healthChecks++;return route.fulfill({json:{healthy:true,checked_at:'2026-11-18T10:00:00Z'}});}
        if(path.endsWith('/keys')){
            if(failSave){failSave=false;return route.fulfill({status:503,json:{detail:'Credential store unavailable'}});}
            provider.keys_status.api_key=true;provider.keys_health.api_key='ok';
            return route.fulfill({json:{provider}});
        }
        return route.fallback();
    });
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('/settings#provider-list');
    const row=page.getByTestId('provider-row-polygon');
    await expect(row).toContainText('Massive');
    await row.getByRole('button',{name:'Check',exact:true}).click();
    await expect(row).toContainText('Check passed');
    const initialProviderReads=providerReads;
    await row.getByRole('button',{name:'Manage connection',exact:true}).click();
    const input=row.getByLabel('Massive API Key',{exact:true});
    await input.fill('fixture-new-key');
    await row.getByRole('button',{name:'Save Massive API Key',exact:true}).click();
    await expect(row.getByRole('status')).toContainText('Saved. Use Check');
    await expect(input).toHaveValue('');
    await expect(row.getByRole('button',{name:'Save Massive API Key',exact:true})).toBeDisabled();
    await expect(page.getByText('Something went wrong',{exact:false})).toHaveCount(0);
    await row.getByRole('button',{name:'Check',exact:true}).click();
    await expect(row).toContainText('Check passed');
    expect(healthChecks).toBe(2);expect(providerReads).toBe(initialProviderReads);
    failSave=true;
    await input.fill('fixture-retry-key');
    await row.getByRole('button',{name:'Save Massive API Key',exact:true}).click();
    await expect(row.getByRole('alert')).toContainText('Credential store unavailable');
    await expect(input).toHaveValue('fixture-retry-key');
    await row.getByRole('button',{name:'Save Massive API Key',exact:true}).click();
    await expect(row.getByRole('status')).toContainText('Saved. Use Check');
    expect(errors).toEqual([]);
});

test('Market index selection opens its canonical ticker in Terminal',async({page})=>{
    await installTerminalCatalog(page);
    await page.route('**/api/v1/market/indices',route=>route.fulfill({json:[{symbol:'^NSEI',sym:'NIFTY 50',region:'IN',value:25000,dayPct:0.01}]}));
    await page.goto('/markets');
    await page.locator('.mkt-idx').filter({hasText:'NIFTY 50'}).click();
    await expect(page).toHaveURL(/\/terminal\/%5ENSEI$/);
    await expect(page.getByRole('button',{name:'Candle',exact:true})).toBeVisible();
});

test('Market explorer preserves the selected asset beyond Terminal first page',async({page})=>{
    await installTerminalCatalog(page);
    let universeReads=0;
    const asset={sym:'RELIANCE.NS',name:'Reliance Industries',region:'IN',class:'stocks',ex:'NSE',currency:'INR',price:1300};
    await page.route('**/api/v1/market/universe**',route=>{
        universeReads++;
        return route.fulfill({json:{items:universeReads<=2?[asset]:[],total:55000,page:1,page_size:10,total_pages:5500,filters:{}}});
    });
    // Navigation must work even if a subsequent search is unavailable.
    await page.route('**/api/v1/market/search**',route=>route.fulfill({status:503,json:{detail:'Search unavailable'}}));
    await page.goto('/markets');
    await page.locator('.mkt-row').filter({hasText:'RELIANCE.NS'}).click();
    await expect(page).toHaveURL(/\/terminal\/RELIANCE\.NS$/);
    await expect(page.getByRole('button',{name:'Candle',exact:true})).toBeVisible();
    await expect(page.getByText('Reliance Industries',{exact:true}).first()).toBeVisible();
});

test('Market Europe, Asia and All regions render their scoped catalog rows',async({page})=>{
    await fixture(page);
    await page.route('**/api/v1/market/universe**',route=>{
        const region=new URL(route.request().url()).searchParams.get('region');
        const symbols=region==='EU'?['ASML.AS']:region==='AS'?['7203.T']:region==='ALL'?['ASML.AS','7203.T']:['RELIANCE.NS'];
        return route.fulfill({json:{items:symbols.map(sym=>({sym,name:`${sym} catalog`,class:'stocks',price:null,region})),total:symbols.length,page:1,total_pages:1,filters:{}}});
    });
    await page.goto('/markets');
    for(const [label,symbols] of [['Europe',['ASML.AS']],['Asia',['7203.T']],['All regions',['ASML.AS','7203.T']]]){
        await page.getByRole('button',{name:label,exact:true}).click();
        for(const symbol of symbols)await expect(page.locator('.mkt-row').filter({hasText:symbol})).toBeVisible();
    }
});

test('basket overview and Holdings open the exact asset page',async({page})=>{
    await fixture(page);
    await page.route('**/api/v1/market/themes/capex',route=>route.fulfill({json:{id:'capex',name:'Capex fixture',constituents:[{sym:'AAPL',name:'Apple',weight:1,price:100,rsi:50}],fundamentals:{pe:20}}}));
    await page.goto('/markets/themes/capex');
    await page.getByRole('button',{name:'AAPL',exact:true}).click();
    await expect(page).toHaveURL(/\/assets\/AAPL$/);
    await page.goto('/markets/themes/capex');
    await page.getByRole('button',{name:'Holdings',exact:true}).click();
    await page.getByRole('button',{name:'Open AAPL asset',exact:true}).click();
    await expect(page).toHaveURL(/\/assets\/AAPL$/);
});

test('asset news can refresh an empty store and provider failures remain visible',async({page})=>{
    await fixture(page);
    let fail=true;
    await page.route('**/api/v1/news/AAPL/refresh',route=>fail?route.fulfill({status:502,json:{detail:'News provider unavailable'}}):route.fulfill({json:{added:1,items:[{id:1,title:'Apple fixture news',source:'fixture',url:'https://example.test/news',published_at:'2026-11-18T08:00:00Z'}]}}));
    await page.goto('/assets/AAPL');
    const panel=page.locator('#section-news');
    await panel.getByRole('button',{name:'Refresh news',exact:true}).click();
    await expect(panel.getByRole('alert')).toContainText('News provider unavailable');
    fail=false;
    await panel.getByRole('button',{name:'Refresh news',exact:true}).click();
    await expect(panel.getByText('Apple fixture news',{exact:true})).toBeVisible();
});

test('Terminal renders named theme links, actual weight and unavailable correlation',async({page})=>{
    await installTerminalCatalog(page);
    await page.route('**/api/v1/market/themes-for/AAPL',route=>route.fulfill({json:[{id:'capex',name:'Capex fixture',weight:0.25,correlation:null,samples:3}]}));
    await page.goto('/terminal/AAPL');
    await expect(page.getByRole('link',{name:'Capex fixture'})).toHaveAttribute('href','/markets/themes/capex');
    await expect(page.getByText('25% weight',{exact:true})).toBeVisible();
    await expect(page.getByText('Correlation unavailable · 3 matched returns',{exact:true})).toBeVisible();
});

test('Settings opens directly and portfolio switching stays in Management',async({page})=>{
    await fixture(page);
    const second='b1000000-0000-4000-8000-000000000099';
    await page.route('**/api/v1/portfolio/portfolios*',route=>route.fulfill({json:[{id:portfolioId,name:'Primary portfolio'},{id:second,name:'Other portfolio'}]}));
    await page.goto('/markets');
    const sidebar=page.locator('aside');
    await expect(sidebar.getByRole('combobox')).toHaveCount(0);
    await sidebar.getByRole('button',{name:'Settings',exact:true}).click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByRole('button',{name:'Management',exact:true}).click();
    await page.getByRole('combobox',{name:'Active portfolio',exact:true}).selectOption(second);
    await expect(sidebar.getByRole('button',{name:'Other portfolio',exact:true})).toBeVisible();
    expect(await page.evaluate(()=>localStorage.getItem('active_portfolio_id'))).toBe(second);
});

test('chat exposes a correlated request reference and preserves failed questions',async({page})=>{
    await fixture(page);let capturedId;let fail=true;
    await page.route('**/api/v1/ai/qa',route=>{
        capturedId=route.request().headers()['x-request-id'];
        return fail?route.fulfill({status:502,json:{detail:'Provider unavailable'}}):route.fulfill({json:{response:'Fixture response',generation_id:'fixture-generation'}});
    });
    await page.goto('/markets');
    await page.getByRole('button',{name:'Ask Aureon',exact:true}).click();
    const input=page.getByRole('textbox',{name:'Question for Aureon'});
    await input.fill('Fixture question');await page.getByRole('button',{name:'Send',exact:true}).click();
    await expect(page.getByRole('alert')).toContainText('Provider unavailable');
    await expect(input).toHaveValue('Fixture question');
    await page.getByText(/Request failed/).click();
    await expect(page.getByText(capturedId,{exact:true})).toBeVisible();
    fail=false;await page.getByRole('button',{name:'Send',exact:true}).click();
    await expect(page.getByTestId('aureon-answer')).toHaveText('Fixture response');
    await expect(page.getByText(/Request completed/)).toBeVisible();
});

test('mobile Settings navigation works without an account drawer',async({page})=>{
    await fixture(page);await page.setViewportSize({width:390,height:844});
    await page.goto('/markets');
    const nav=page.getByRole('navigation',{name:'Mobile navigation'});
    await nav.getByRole('button',{name:'Settings',exact:true}).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole('button',{name:'Account',exact:true})).toHaveCount(0);
    const sections=page.getByRole('combobox',{name:'Settings section'});
    await expect(sections).toBeVisible();
    const firstName=await page.getByRole('textbox',{name:/first name/i}).boundingBox();
    expect(firstName.width).toBeGreaterThan(250);
    await sections.selectOption('import-data');
    await expect(page).toHaveURL(/settings#import-data$/);
    await sections.selectOption('job-history');
    await expect(page.getByRole('heading',{name:'Run History',exact:true})).toBeVisible();
});

test('crypto context loads automatically and failed refresh retains the visible snapshot',async({page})=>{
    await fixture(page);let fail=false;
    await page.route('**/api/v1/market/crypto-context',route=>fail?route.fulfill({status:502,json:{detail:'Provider temporarily unavailable'}}):route.fulfill({json:{global:{btc_dominance_pct:60,eth_dominance_pct:10,total_market_cap_usd:1000,market_cap_change_pct_24h_usd:1,updated_at:'2026-11-18T08:00:00Z'},trending:[{id:'bitcoin',symbol:'BTC',price_change_pct_24h_usd:1}],warnings:['Trending uses the last available observation.'],coverage:{trending:{fetched_at:'2026-11-18T08:00:00Z',stale:true}}}}));
    await page.goto('/markets');
    const section=page.locator('section').filter({has:page.getByRole('heading',{name:'Crypto market context',exact:true})});
    await expect(section.getByText('60.0%',{exact:true})).toBeVisible();
    await expect(section.getByText('BTC',{exact:true})).toBeVisible();
    await expect(section.getByText('₹83.3K',{exact:true})).toBeVisible();
    await expect(section.getByText('Trending uses the last available observation.',{exact:true})).toBeVisible();
    fail=true;await section.getByRole('button',{name:'Refresh',exact:true}).click();
    await expect(section.getByRole('alert')).toContainText('Showing the previous observation');
    await expect(section.getByText('60.0%',{exact:true})).toBeVisible();
});

test('previous-close observations are labelled in asset quote provenance', async ({page}) => {
    await fixture(page);
    await page.route('**/api/v1/assets/AAPL/quote', route => route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({symbol:'AAPL',price:100,last_price:100,currency:'USD',source:'Massive',price_kind:'previous_close',last_updated:'2026-11-17T14:30:00Z'})}));
    await page.goto('/assets/AAPL');
    await expect(page.getByText('Massive · Previous close', {exact:false})).toBeVisible();
});

test('unavailable FX never uses fixed historical or parity conversion rates', async ({page}) => {
    await fixture(page);
    await page.goto('/assets/AAPL');
    const result = await page.evaluate(async () => {
        const {fmtMoneyWith,convert} = await import('/src/pages/aureon/marketData.js');
        return {missing:fmtMoneyWith(10,'USD','INR',{INR:1}),same:fmtMoneyWith(10,'USD','USD',{INR:1}),
            unsupported:Number.isNaN(convert(10,'XYZ','INR',{INR:1})),observed:convert(1,'USD','INR',{INR:1,USD:0.01})};
    });
    expect(result).toEqual({missing:'—',same:'$10.00',unsupported:true,observed:100});
});

async function explorerFixture(page, options={}) {
    await fixture(page);
    const requests=[];
    let fail=!!options.fail;
    await page.route('**/api/v1/market/universe**',route=>{
        const params=Object.fromEntries(new URL(route.request().url()).searchParams);
        requests.push(params);
        if(fail)return route.fulfill({status:503,json:{detail:'Catalog temporarily unavailable'}});
        const pageNumber=Number(params.page)||1;
        const total=params.search==='NO_MATCH' ? 0 : 17;
        const count=total ? pageNumber===1 ? 10 : 7 : 0;
        const items=Array.from({length:count},(_,i)=>({sym:`EXP${(pageNumber-1)*10+i+1}.NS`,name:`Explorer Company ${(pageNumber-1)*10+i+1}`,price:i===1?null:100+i,price_as_of:i===1?null:'2026-11-17T15:30:00Z',quote_source:'fixture',currency:'INR',class:params.category==='funds'?'funds':'stocks',ex:'NSE',region:params.region,dayPct:i===1?null:0.01}));
        return route.fulfill({json:{items,total,page:pageNumber,page_size:10,total_pages:total?2:1,filters:{exchanges:['NSE','BSE'],sectors:['Technology','Energy'],categories:['stocks','etf','funds','crypto']}}});
    });
    return {requests,recover:()=>{fail=false;}};
}

test('Explorer filters and sorting use the full catalog API and reset pagination',async({page})=>{
    const {requests}=await explorerFixture(page);
    await page.goto('/markets');
    const explorer=page.locator('#asset-explorer');
    await expect(explorer.locator('tbody tr')).toHaveCount(10);
    await explorer.getByRole('button',{name:'Next →',exact:true}).click();
    await expect(explorer.getByText('Page 2 of 2')).toBeVisible();
    await expect(explorer.locator('tbody tr')).toHaveCount(7);
    await explorer.getByRole('button',{name:'Price',exact:true}).click();
    await expect(explorer.getByRole('columnheader',{name:'Price'})).toHaveAttribute('aria-sort','descending');
    await expect.poll(()=>requests.at(-1)).toMatchObject({page:'1',page_size:'10',sort:'price',direction:'desc'});
    await explorer.getByLabel('Filter by market').selectOption('NSE');
    await expect.poll(()=>requests.at(-1)).toMatchObject({exchange:'NSE',page:'1'});
    await explorer.getByLabel('Filter by sector').selectOption('Technology');
    await expect.poll(()=>requests.at(-1)).toMatchObject({sector:'Technology'});
    await explorer.getByRole('button',{name:'Mutual funds',exact:true}).click();
    await expect.poll(()=>requests.at(-1)).toMatchObject({category:'funds',sector:'all',page:'1'});
    await explorer.getByLabel('Filter by country or region').selectOption('US');
    await expect.poll(()=>requests.at(-1)).toMatchObject({region:'US',exchange:'all',category:'all'});
});

test('Explorer search supports Escape and reselecting an active tab never gets stuck loading',async({page})=>{
    const {requests}=await explorerFixture(page);
    await page.goto('/markets');
    const explorer=page.locator('#asset-explorer');
    await expect(explorer.locator('tbody tr')).toHaveCount(10);
    await explorer.getByRole('button',{name:'All assets',exact:true}).click();
    await expect(explorer.getByRole('table')).toBeVisible();
    const input=explorer.getByRole('textbox',{name:'Search asset catalog'});
    await input.fill('RELIANCE');
    await expect.poll(()=>requests.at(-1).search).toBe('RELIANCE');
    await input.press('Escape');
    await expect(input).toHaveValue('');
    await expect.poll(()=>requests.at(-1).search||'').toBe('');
    await expect(explorer.getByRole('table')).toBeVisible();
});

test('Explorer empty results reset every filter and missing quotes stay explicit',async({page})=>{
    const {requests}=await explorerFixture(page);
    await page.goto('/markets');
    const explorer=page.locator('#asset-explorer');
    await expect(explorer.getByText('No quote yet',{exact:true})).toBeVisible();
    await expect(explorer.getByText('AI Rating',{exact:true})).toHaveCount(0);
    await explorer.getByRole('textbox',{name:'Search asset catalog'}).fill('NO_MATCH');
    await expect(explorer.getByRole('heading',{name:'No assets match these filters'})).toBeVisible();
    await explorer.getByRole('button',{name:'Clear filters and explore all assets'}).click();
    await expect.poll(()=>requests.at(-1)).toMatchObject({region:'ALL',category:'all',exchange:'all',sector:'all',page:'1'});
    await expect(explorer.locator('tbody tr')).toHaveCount(10);
});

test('Explorer offers a working catalog retry',async({page})=>{
    const state=await explorerFixture(page,{fail:true});
    await page.goto('/markets');
    const explorer=page.locator('#asset-explorer');
    await expect(explorer.getByRole('alert')).toContainText('We couldn’t load the catalog');
    state.recover();
    await explorer.getByRole('button',{name:'Try again',exact:true}).click();
    await expect(explorer.locator('tbody tr')).toHaveCount(10);
});

test('Explorer remains usable at phone width with no clipped controls',async({page})=>{
    await page.setViewportSize({width:390,height:844});
    await explorerFixture(page);
    await page.goto('/markets');
    const explorer=page.locator('#asset-explorer');
    await expect(explorer.locator('tbody tr')).toHaveCount(10);
    await explorer.scrollIntoViewIfNeeded();
    const geometry=await explorer.evaluate(el=>({width:el.getBoundingClientRect().width,scroll:el.scrollWidth,client:el.clientWidth}));
    expect(geometry.scroll).toBeLessThanOrEqual(geometry.client+1);
    expect(geometry.width).toBeLessThanOrEqual(390);
    await expect(explorer.getByLabel('Filter by country or region')).toBeVisible();
    await explorer.getByRole('combobox',{name:'Sort assets',exact:true}).selectOption('price:desc');
    await expect(explorer.locator('tbody tr')).toHaveCount(10);
    await explorer.getByRole('link',{name:'Open EXP1.NS in Terminal',exact:true}).click();
    await expect(page).toHaveURL(/\/terminal\/EXP1\.NS$/);
});

test('Watchlist defaults to readable names and index points, with AI research retained',async({page})=>{
    await fixture(page);
    await page.route('**/api/v1/watchlist/',route=>route.fulfill({json:[{id:'indices',name:'My indices',symbols:[{symbol:'^NSEI',name:'NIFTY 50',currency:'INR',currentPrice:25000,previousClose:24900}]}]}));
    await page.goto('/watchlist');
    const table=page.locator('.watchlist-table');
    await expect(table.locator('.asset-identity strong')).toHaveText('NIFTY 50');
    await expect(table).toContainText('25,000 pts');
    await expect(table.getByText('AI Rating',{exact:true})).toBeHidden();
    await page.getByRole('button',{name:'Research & AI',exact:true}).click();
    await expect(table.getByText('AI Rating',{exact:true})).toBeVisible();
    await table.locator('.wl-row').getByRole('button').first().click();
    await expect(page).toHaveURL(/terminal\/(%5E|\^)NSEI$/);
});

test('chat uses the loaded asset name, preserves full replies and closes with Escape',async({page})=>{
    await fixture(page);
    const full='Evidence and risks. '.repeat(70)+'Final evidence marker.';
    await page.addInitScript(answer=>sessionStorage.setItem('aureon-research-chat-v1',JSON.stringify({shared:[{question:'Review',context:'signal:AAPL',answer}]})),full);
    await page.goto('/assets/AAPL');
    await page.getByRole('button',{name:'Ask Aureon',exact:true}).click();
    await expect(page.getByText('Ask Aureon · Apple',{exact:true})).toBeVisible();
    const answer=page.getByTestId('aureon-answer');
    await expect(answer.getByText(/Final evidence marker/)).toBeHidden();
    await answer.getByText('Read full reply',{exact:true}).click();
    await expect(answer.getByText(/Final evidence marker/)).toBeVisible();
    await page.getByRole('textbox',{name:'Question for Aureon'}).press('Escape');
    await expect(page.getByRole('button',{name:'Ask Aureon',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Ask Aureon',exact:true}).click();
    await expect(page.getByText('You: Review',{exact:true})).toBeVisible();
});

test('Run History keeps server filters and pagination with readable elapsed time',async({page})=>{
    await fixture(page);
    const requests=[];
    await page.route('**/api/v1/config/jobs/logs**',route=>{
        const url=new URL(route.request().url());requests.push({status:url.searchParams.get('status'),offset:url.searchParams.get('offset')});
        const later=Number(url.searchParams.get('offset'))>0;
        return route.fulfill({json:{total:2,logs:[{id:later?'two':'one',job_name:later?'refresh_prices':'fetch_news',status:'SUCCESS',started_at:'2026-11-18T08:00:00Z',duration_ms:65000,result_summary:{symbol:later?'MSFT':'AAPL',processed:1}}]}});
    });
    await page.goto('/settings#job-history');
    await expect(page.getByRole('cell',{name:'1m 5s',exact:true})).toBeVisible();
    await page.getByPlaceholder('Job or symbol…').fill('AAPL');
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(1);
    await page.getByRole('button',{name:'Load more',exact:true}).click();
    await expect.poll(()=>requests.some(r=>r.offset==='1')).toBe(true);
    await page.getByPlaceholder('Job or symbol…').fill('');
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(2);
    await page.getByRole('button',{name:'failed',exact:true}).click();
    await expect.poll(()=>requests.some(r=>r.status==='failed'&&r.offset==='0')).toBe(true);
});

test('Portfolio empty state prioritizes import and hides empty performance',async({page})=>{
    await fixture(page);
    await page.goto('/portfolio');
    await expect(page.getByRole('heading',{name:'Start your portfolio'})).toBeVisible();
    await expect(page.getByRole('heading',{name:'Performance',exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'Import holdings',exact:true}).click();
    await expect(page).toHaveURL(/settings#import-data$/);
});

test('Terminal stacks the chart first at phone width and keeps AI analysis reachable',async({page})=>{
    await page.setViewportSize({width:390,height:844});
    await installTerminalCatalog(page);
    await page.goto('/terminal/AAPL');
    const chart=page.locator('.terminal-chart');
    await expect(chart).toBeVisible();
    expect(await chart.evaluate(el=>getComputedStyle(el).order)).toBe('-1');
    const box=await page.locator('.terminal-layout').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));
    expect(box.scroll).toBeLessThanOrEqual(box.width+1);
    await expect(page.getByRole('button',{name:'Run AI',exact:true})).toBeVisible();
});

test('Transactions offers compact and full columns without losing origin and costs',async({page})=>{
    await fixture(page);
    await page.route('**/api/v1/portfolio/portfolios/*/transactions',route=>route.fulfill({json:[{id:'transaction',symbol:'AAPL',asset_name:'Apple Inc.',transaction_type:'buy',quantity:2,price:100,fees:1,taxes:2,transaction_date:'2026-11-18',notes:'Fixture ledger'}]}));
    await page.goto('/transactions');
    const ledger=page.locator('.transaction-ledger');
    await expect(ledger.locator('.asset-identity strong')).toHaveText('Apple Inc.');
    await expect(ledger.getByText('Fees',{exact:true})).toBeHidden();
    await page.getByRole('button',{name:'All details',exact:true}).click();
    await expect(ledger.getByText('Fees',{exact:true})).toBeVisible();
    await expect(ledger.getByText('Fixture ledger',{exact:true})).toBeVisible();
    await expect(ledger).toContainText('2026-11-18');
});

test('Basket groups preserve technical views and shared chat uses the basket name',async({page})=>{
    await fixture(page);
    const id='c1000000-0000-4000-8000-000000000001';
    await page.route(`**/api/v1/market/themes/${id}`,route=>route.fulfill({json:{id,name:'Energy transition',constituents:[{sym:'AAPL',name:'Apple',weight:1}],fundamentals:{pe:20}}}));
    await page.goto(`/markets/themes/${id}`);
    await page.getByRole('button',{name:'Analysis',exact:true}).click();
    await expect(page.getByRole('button',{name:'Technical',exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Recommendations',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Ask Aureon',exact:true}).first().click();
    await page.getByRole('button',{name:'Open research chat',exact:true}).click();
    await expect(page.getByText('Ask Aureon · Energy transition',{exact:true})).toBeVisible();
    await expect(page.locator('.chat-drawer')).not.toContainText(id);
});

test('Mobile Watchlist contains its wide table and retains view controls',async({page})=>{
    await page.setViewportSize({width:390,height:844});
    await fixture(page);
    await page.route('**/api/v1/watchlist/',route=>route.fulfill({json:[{id:'indices',name:'Indices',symbols:[{symbol:'^NSEI',name:'NIFTY 50',currency:'INR',currentPrice:25000}]}]}));
    await page.goto('/watchlist');
    await expect(page.getByRole('button',{name:'Research & AI',exact:true})).toBeVisible();
    const box=await page.locator('.watchlist-layout').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));
    expect(box.scroll).toBeLessThanOrEqual(box.width+1);
    await page.getByRole('button',{name:'Research & AI',exact:true}).click();
    await expect(page.locator('.watchlist-table')).toHaveAttribute('data-view','research');
});

test('Desktop alerts are directly accessible without hiding AI Usage',async({page})=>{
    await fixture(page);
    await page.goto('/decisions?tab=ai-performance');
    await expect(page.getByRole('tab',{name:'AI Usage',exact:true})).toHaveAttribute('aria-selected','true');
    await page.getByRole('link',{name:'Notifications',exact:true}).click();
    await expect(page).toHaveURL(/notifications$/);
});

test('Portfolio Sync exposes broker automation switches by default and saves them separately',async({page})=>{
    await fixture(page);
    const jobs=['sync_groww','sync_binance'].map(job_name=>({job_name,enabled:false,schedule_display:'Manual only',last_status:null}));
    let updates=0;
    await page.route('**/api/v1/config/jobs**',async route=>{
        const req=route.request();
        if(req.method()==='PUT') {const name=new URL(req.url()).pathname.split('/').at(-1);jobs.find(job=>job.job_name===name).enabled=req.postDataJSON().enabled;updates++;}
        return route.fulfill({json:{jobs}});
    });
    await page.goto('/settings#job-status');
    const groww=page.getByRole('switch',{name:'Groww Sync automation',exact:true});
    await expect(groww).toBeVisible();
    await expect(groww).toHaveAttribute('aria-checked','false');
    await expect(page.getByRole('switch',{name:'Binance Sync automation',exact:true})).toBeVisible();
    await groww.click();
    expect(updates).toBe(0);
    await page.getByRole('button',{name:'Save',exact:true}).click();
    await expect.poll(()=>updates).toBe(1);
    await expect(groww).toHaveAttribute('aria-checked','true');
    await expect(page.getByText('1 of 2 jobs enabled',{exact:true})).toBeVisible();
});

test('Partial broker status explains coverage and links to separate sync automation',async({page})=>{
    await fixture(page);
    await page.route('**/api/v1/config/providers',route=>route.fulfill({json:{providers:[{provider_name:'groww',provider_type:'broker',enabled:true,status:'PARTIAL',key_names:['api_key','api_secret'],keys_status:{api_key:true,api_secret:true},keys_health:{api_key:'ok',api_secret:'ok'},config:{}}]}}));
    await page.route('**/api/v1/portfolio/sync/status',route=>route.fulfill({json:[]}));
    await page.goto('/settings#provider-list');
    const broker=page.getByTestId('provider-row-groww');
    await expect(broker).toContainText('Partial means limited adapter coverage');
    await expect(page.getByText('1 of 1 enabled with required credentials.',{exact:false})).toBeVisible();
    await broker.getByRole('link',{name:'Manage sync automation →',exact:true}).click();
    await expect(page).toHaveURL(/settings#job-status$/);
});

test('NPS history previews multiple years before any import and merges overlaps',async({page})=>{
 await fixture(page);let commits=0;const order=[];
 await page.route('**/api/v1/portfolio/portfolios/*/import/nps',route=>{
  const body=route.request().postData()||'',first=body.includes('one.csv');
  if(body.includes('name="preview"'))return route.fulfill({json:{preview:true,holdings_count:1,transactions_parsed:2,transactions_new:2,transactions_skipped:0,transaction_keys:(first?['a','b']:['b','c']).map(key=>({key,duplicate:false})),first_date:first?'2024-04-01':'2025-04-01',last_date:first?'2025-03-01':'2026-03-01',observation_dates:[first?'2025-03-31':'2026-03-31'],warnings:[]}});
  commits++;order.push(first?'one':'two');return route.fulfill({json:{holdings_imported:1,transactions_committed:first?2:1,transactions_skipped:first?0:1,older_snapshots_skipped:0}});
 });
 await page.goto('/settings#import-data');await page.getByRole('button',{name:'NPS Import',exact:true}).click();
 await page.getByLabel('Select NPS statements',{exact:true}).setInputFiles([{name:'two.csv',mimeType:'text/csv',buffer:Buffer.from('fixture')},{name:'one.csv',mimeType:'text/csv',buffer:Buffer.from('fixture')}]);
 await expect(page.getByRole('button',{name:'Import reviewed history',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Preview statements',exact:true}).click();
 await expect(page.getByText('3 distinct new transaction rows in the preview.',{exact:false})).toBeVisible();expect(commits).toBe(0);
 await page.getByRole('button',{name:'Import reviewed history',exact:true}).click();
 await expect.poll(()=>commits).toBe(2);expect(order).toEqual(['one','two']);
 await expect(page.getByText('1 added · 1 duplicates · 0 older balances preserved',{exact:true})).toBeVisible();
});

test('EPF history exposes password failures and retries without committing',async({page})=>{
 await fixture(page);let unlocked=false,commits=0;
 await page.route('**/api/v1/portfolio/portfolios/*/import/epf',route=>{
  const body=route.request().postData()||'';
  if(!body.includes('name="preview"'))commits++;
  if(!unlocked)return route.fulfill({status:400,json:{detail:'PDF_PASSWORD_REQUIRED'}});
  return route.fulfill({json:{preview:true,transactions_parsed:1,transactions_skipped:0,transaction_keys:[{key:'epf-1',duplicate:false}],first_date:'2025-04-01',last_date:'2025-04-01',observation_dates:['2026-03-31'],warnings:['EPS pension is separate']}});
 });
 await page.goto('/settings#import-data');await page.getByRole('button',{name:'EPF Import',exact:true}).click();
 await page.getByLabel('Select EPF statements',{exact:true}).setInputFiles({name:'passbook.pdf',mimeType:'application/pdf',buffer:Buffer.from('fixture')});
 await page.getByRole('button',{name:'Preview statements',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('correct PDF password');
 unlocked=true;await page.getByLabel('EPF PDF password',{exact:true}).fill('fixture-only');
 await page.getByRole('button',{name:'Preview statements',exact:true}).click();
 await expect(page.getByRole('button',{name:'Import reviewed history',exact:true})).toBeEnabled();expect(commits).toBe(0);
});

test('Claude statement review requires all pages and keeps unpriced rows visible',async({page})=>{
 await fixture(page);let parsed=0,committed=0;
 const ids=['d1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000002'];
 await page.route('**/api/v1/portfolio/portfolios/*/import/cdsl/ocr-preview',route=>{
  parsed++;const pageNumber=parsed%2===1?1:2;
  return route.fulfill({json:{generation_id:ids[pageNumber-1],total_pages:2,next_page:pageNumber===1?2:null,pages:[{page:pageNumber,page_type:'transactions',text:'Source text <script>must stay text</script>',warnings:[],rows:[{asset_name:'Example asset',isin:'INE000000001',date:'2026-01-01',action:'CREDIT',record_type:'movement',quantity:2,unit_price:null,import_issue:'Movement retained in review; price not supplied'}]}]}});
 });
 await page.route('**/api/v1/portfolio/portfolios/*/import/cdsl/ai-commit',route=>{
  const body=route.request().postDataJSON();if(!body.preview)committed++;
  expect(body.generation_ids).toEqual(ids);
  return route.fulfill({json:body.preview?{ready_trades:0,rows_retained_for_review:2,reconciliation:{status:'unavailable',expected:null}}:{rows_imported:0,duplicates:0,rows_retained_for_review:2}});
 });
 await page.goto('/settings#import-data');await page.getByRole('button',{name:'CAS Import',exact:true}).click();
 await page.getByLabel('Select CAS statement',{exact:true}).setInputFiles({name:'statement.pdf',mimeType:'application/pdf',buffer:Buffer.from('fixture')});
 await page.getByLabel('CAS PDF password',{exact:true}).fill('fixture-only');
 await expect(page.getByRole('button',{name:'Store reviewed history',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Parse statement with Claude CLI',exact:true}).click();
 await expect(page.getByText('2 of 2 source pages extracted',{exact:false})).toBeVisible();expect(committed).toBe(0);
 await page.getByText('Page 1 · transactions · 1 rows',{exact:true}).click();
 await expect(page.getByText('Price not supplied',{exact:false}).first()).toBeVisible();
 await page.getByRole('button',{name:'Store reviewed history',exact:true}).click();
 await expect.poll(()=>committed).toBe(1);
 await expect(page.getByText('0 trade rows added · 0 duplicates skipped · 2 rows retained in structured review.',{exact:true})).toBeVisible();
 expect(await page.locator('script').filter({hasText:'must stay text'}).count()).toBe(0);
});

test('saved retirement review explains EPF components and keeps source text escaped',async({page})=>{
 await fixture(page);const runId='d1000000-0000-4000-8000-000000000009';
 await page.route('**/api/v1/portfolio/portfolios/*/import/history',route=>route.fulfill({json:[{id:runId,source:'epf',filename:'fixture-passbook.pdf',status:'SUCCESS',rows_committed:1,rows_skipped:0,has_review:true,started_at:'2026-11-18T10:00:00Z'}]}));
 await page.route('**/api/v1/portfolio/portfolios/*/import/history/*/review',route=>route.fulfill({json:{source:'epf',transferred_accounts_closed:1,statement:{holdings:[{symbol:'EPF-FIXTURE',name:'Example EPF member',as_of_date:'2026-11-18',current_value:13000}],transfers:[{}],summary:{reconciliation:{status:'matched'},employee_balance:10000,employer_balance:3000,pension_balance:5000},source_pages:['Evidence <script>never execute</script>']}}}));
 await page.goto('/transactions');await page.getByRole('button',{name:'Import history',exact:true}).click();
 await page.getByText('fixture-passbook.pdf',{exact:true}).click();
 await expect(page.getByText('Statement reconciliation · EPF',{exact:true})).toBeVisible();
 await expect(page.getByText('EPS pension',{exact:false}).first()).toContainText('excluded from EPF valuation');
 await page.getByText('Preserved source text and rows',{exact:true}).click();
 await expect(page.getByText('Evidence <script>never execute</script>',{exact:true})).toBeVisible();
 expect(await page.locator('script').filter({hasText:'never execute'}).count()).toBe(0);
});

test('statement holdings show their source and avoid manual valuation or fabricated P&L',async({page})=>{
 await fixture(page);
 await page.route('**/api/v1/portfolio/portfolios/*/positions',route=>route.fulfill({json:[{id:'fixture-epf',symbol:'EPF-FIXTURE',quantity:1,avg_buy_price:10000,price:13000,price_source:'statement',currency:'INR',wallet:'spot'}]}));
 await page.goto('/portfolio');
 await expect(page.getByText('Statement',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Update val.',exact:true})).toHaveCount(0);
 await expect(page.getByText('+30.0%',{exact:true})).toHaveCount(0);
});

test('retirement transaction quantities preserve the reported fractional units',async({page})=>{
 await fixture(page);
 await page.route('**/api/v1/portfolio/portfolios/*/transactions',route=>route.fulfill({json:[{id:'fractional-nps',symbol:'NPS-FIXTURE-E-T1',asset_name:'Example NPS scheme',transaction_type:'buy',quantity:12.3456,price:100,transaction_date:'2026-11-18',broker:'nps',kind:'trade'}]}));
 await page.goto('/transactions');
 await expect(page.locator('.transaction-ledger').getByText('12.3456',{exact:true})).toBeVisible();
});

test('source income is read-only and shows unknown monetary conversion explicitly',async({page})=>{
 await fixture(page);
 await page.route('**/api/v1/portfolio/portfolios/*/transactions',route=>route.fulfill({json:[{id:'source-income',symbol:'BTC-USD',transaction_type:'FUNDING_FEE',quantity:-0.00123456,price:null,transaction_date:'2026-11-18',broker:'binance',kind:'broker_income',read_only:true,settlement_asset:'BTC',valuation_status:'unavailable',valuation_note:'Settlement asset units; historical monetary conversion unavailable'}]}));
 await page.goto('/transactions');
 await expect(page.getByText('Unvalued',{exact:true})).toBeVisible();
 await expect(page.locator('.transaction-ledger')).toContainText('Synced');
 await expect(page.getByText('-0.00123456',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Edit transaction',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Delete transaction',exact:true})).toHaveCount(0);
});

test('portfolio activity requests real events and keeps unconverted income unvalued',async({page})=>{
 await fixture(page);
 let excludedSnapshots=false;
 await page.route('**/api/v1/portfolio/portfolios/*/transactions?**',route=>{
  excludedSnapshots=new URL(route.request().url()).searchParams.get('exclude_snapshots')==='true';
  return route.fulfill({json:[{id:'income',symbol:'BTC-USD',transaction_type:'FUNDING_FEE',quantity:-0.001,price:null,currency:'USD',kind:'broker_income',broker:'binance',valuation_note:'Historical conversion unavailable',transaction_date:'2026-11-18'}]});
 });
 await page.goto('/portfolio');
 const activity=page.locator('#portfolio-portfolio-activity');
 await expect(activity.getByText('Unvalued',{exact:true})).toBeVisible();
 await expect(activity).toContainText('FUNDING FEE');
 await expect(activity).not.toContainText('$0');
 expect(excludedSnapshots).toBe(true);
});

test('Decisions groups missing history separately from tracked retirement and derivative signals',async({page})=>{
 await fixture(page);
 await page.route('**/api/v1/recommendation/recommendations/generate',route=>route.fulfill({json:{count:2,signals_count:3,limited_count:2,message:'Available evidence; missing context disclosed.',skipped:[{symbol:'AAPL',name:'Apple',code:'history_missing',reason:'11 daily closes; RSI needs 15.'}],tracked:[{symbol:'NPS-FIXTURE',name:'Retirement account',reason:'Statement-valued holding.'}],technical_only:[{symbol:'BTCUSDT-USDM',name:'Bitcoin futures',reason:'Technical signals; margin-aware review required.'}]}}));
 await page.goto('/decisions');await page.getByRole('button',{name:'Generate signals & recommendations',exact:true}).click();
 await expect(page.getByRole('status').filter({hasText:'2 assessments'})).toContainText('3 technical signals');
 await expect(page.getByText('Data needs attention (1)',{exact:true})).toBeVisible();
 await expect(page.getByText('Statement-valued holding.',{exact:false})).toBeHidden();
 await page.getByText('Data needs attention (1)',{exact:true}).click();
 await expect(page.getByRole('button',{name:'Update price history',exact:true})).toBeVisible();
 await expect(page.getByRole('link',{name:'Open asset analysis',exact:true})).toHaveAttribute('href','/assets/AAPL');
});

test('price-history action follows a real job and refreshes the chart only after completion',async({page})=>{
 await fixture(page);let polls=0,charts=0;
 const task='f1000000-0000-4000-8000-000000000001';
 await page.route('**/api/v1/market/symbols/AAPL/backfill',route=>route.fulfill({json:{task_id:task,status:'queued'}}));
 await page.route('**/api/v1/market/symbols/AAPL/backfill/*',route=>{polls++;return route.fulfill({json:polls===1?{status:'RUNNING'}:{status:'SUCCESS',result:{daily_observations:50,signal_ready:true,required_daily_closes:15}}});});
 await page.route('**/api/v1/assets/AAPL/chart*',route=>{charts++;return route.fulfill({json:[{timestamp:1735689600,close:100}]});});
 await page.goto('/assets/AAPL');await page.getByRole('button',{name:'Update price history',exact:true}).click();
 await expect(page.getByRole('button',{name:'Updating history…',exact:true})).toBeDisabled();
 await expect(page.getByText('50 daily observations available · indicators ready',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Update price history',exact:true})).toBeEnabled();
 expect(polls).toBeGreaterThanOrEqual(2);await expect.poll(()=>charts).toBeGreaterThanOrEqual(2);
});

test('price-history failures are visible and allow retry',async({page})=>{
 await fixture(page);const task='f1000000-0000-4000-8000-000000000002';
 await page.route('**/api/v1/market/symbols/AAPL/backfill',route=>route.fulfill({json:{task_id:task,status:'queued'}}));
 await page.route('**/api/v1/market/symbols/AAPL/backfill/*',route=>route.fulfill({json:{status:'FAILED',error:'Provider quota exhausted; retry after reset.'}}));
 await page.goto('/assets/AAPL');await page.getByRole('button',{name:'Update price history',exact:true}).click();
 await expect(page.getByText('Provider quota exhausted; retry after reset.',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Update price history',exact:true})).toBeEnabled();
});

test('Decisions counts one technical signal per asset across wallets',async({page})=>{
 await fixture(page);
 await page.route('**/api/v1/portfolio/portfolios/*/positions',route=>route.fulfill({json:['spot','earn'].map(wallet=>({id:wallet,symbol:'BTC-USD',quantity:1,avg_buy_price:90,price:100,price_source:'market',currency:'USD',wallet}))}));
 await page.route('**/api/v1/assets/batch*',route=>route.fulfill({json:{data:{'BTC-USD':{asset:{sym:'BTC-USD',name:'Bitcoin',price:100,class:'crypto'},signal:{symbol:'BTC-USD',signal_type:'HOLD',rsi_14:50,confidence:75}}}}}));
 await page.goto('/decisions');await expect(page.getByRole('tab',{name:'Signals 1',exact:true})).toBeVisible();
});

test('Sidebar collapse persists while labelled navigation remains usable',async({page})=>{
    await fixture(page);
    await page.goto('/watchlist');
    await page.getByRole('button',{name:'Collapse sidebar',exact:true}).click();
    await expect(page.getByRole('button',{name:'Expand sidebar',exact:true})).toHaveAttribute('aria-expanded','false');
    await page.getByRole('button',{name:'Decisions',exact:true}).click();
    await expect(page).toHaveURL(/decisions/);
    await page.reload();
    await expect(page.getByRole('button',{name:'Expand sidebar',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Expand sidebar',exact:true}).click();
    await expect(page.getByRole('button',{name:'Collapse sidebar',exact:true})).toHaveAttribute('aria-expanded','true');
});

test('Watchlist empty state opens a labelled creation dialog and Escape restores focus',async({page})=>{
    await fixture(page);
    await page.goto('/watchlist');
    await page.getByRole('button',{name:'Create watchlist',exact:true}).click();
    await expect(page.getByRole('dialog',{name:'New watchlist'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Create',exact:true})).toBeDisabled();
    await page.getByRole('textbox',{name:'List name'}).fill('Research ideas');
    await expect(page.getByRole('button',{name:'Create',exact:true})).toBeEnabled();
    await page.getByRole('textbox',{name:'List name'}).press('Escape');
    await expect(page.getByRole('dialog',{name:'Discard unsaved changes?'})).toBeVisible();
    await page.getByRole('button',{name:'Keep editing',exact:true}).press('Escape');
    await expect(page.getByRole('dialog',{name:'New watchlist'})).toBeVisible();
    await expect(page.getByRole('textbox',{name:'List name'})).toHaveValue('Research ideas');
    await page.getByRole('textbox',{name:'List name'}).press('Escape');
    await page.getByRole('button',{name:'Discard changes',exact:true}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Create watchlist',exact:true})).toBeFocused();
});

test('Decision views support keyboard navigation and preserve AI access on mobile',async({page})=>{
    await page.setViewportSize({width:390,height:844});
    await fixture(page);
    await page.goto('/decisions');
    await page.getByRole('tab',{name:/Recommendations/}).press('ArrowRight');
    await expect(page.getByRole('tab',{name:/Signals/})).toBeFocused();
    await expect(page.getByRole('button',{name:'Generate signals & recommendations'})).toBeVisible();
    await page.getByRole('tab',{name:/Signals/}).press('ArrowRight');
    await expect(page.getByRole('tab',{name:'Briefings',exact:true})).toHaveAttribute('aria-selected','true');
    await expect(page.getByRole('tabpanel')).toHaveAccessibleName('Briefings');
    await page.getByRole('tab',{name:'Briefings',exact:true}).press('End');
    await expect(page).toHaveURL(/tab=history/);
    await page.getByRole('tab',{name:'History',exact:true}).press('Home');
    await expect(page).toHaveURL(/tab=recommendations/);
});

test('Decision empty states never manufacture calibration, accuracy or token usage',async({page})=>{
    await fixture(page);
    await page.route('**/api/v1/intelligence/calibration',r=>r.fulfill({json:{high:{total_recommendations:21,evaluated_outcomes:0,win_rate:null,average_return:null},medium:{total_recommendations:0,evaluated_outcomes:0,win_rate:null,average_return:null},low:{total_recommendations:0,evaluated_outcomes:0,win_rate:null,average_return:null}}}));
    await page.route('**/api/v1/analytics/decisions/metrics',r=>r.fulfill({json:{rows:[],accuracy:[{days:30,samples:0,hit_rate:null,pending:0,missing_prices:0}]}}));
    await page.route('**/api/v1/analytics/ai/usage',r=>r.fulfill({json:{total_generations:1,total_tokens:null,by_model:[{provider:'claude_cli',model:'saved-model',generation_count:1,total_tokens:null,avg_latency_ms:null}]}}));
    await page.goto('/decisions');
    await expect(page.getByText(/No evaluated outcomes yet/)).toBeVisible();
    await expect(page.getByText('0% · 21 records',{exact:true})).toHaveCount(0);
    await page.getByRole('tab',{name:'Historical Accuracy',exact:true}).click();
    await expect(page.getByText(/No recorded recommendations to evaluate/)).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
    await page.route('**/api/v1/analytics/decisions/metrics',r=>r.fulfill({json:{rows:[{id:'saved'}],accuracy:[{days:30,samples:0,hit_rate:null,pending:1,missing_prices:0}]}}));
    await page.reload();
    await expect(page.getByText(/Saved recommendations exist, but no directional outcomes/)).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
    await page.getByRole('tab',{name:'AI Usage',exact:true}).click();
    await expect(page.getByText(/Tokens: Not reported/)).toBeVisible();
    await expect(page.getByRole('cell',{name:'claude_cli / saved-model',exact:true})).toBeVisible();
});

test('Data gaps shows only used sources and never treats an inactive ledger as missing trades',async({page})=>{
    await fixture(page);
    await page.route('**/api/v1/portfolio/sync/status',r=>r.fulfill({json:[{provider:'groww',status:'auth_required',positions_count:0,last_synced_at:null}]}));
    await page.route('**/api/v1/portfolio/portfolios/*/transactions/broker-coverage',r=>r.fulfill({json:{}}));
    await page.goto('/transactions');
    await page.getByRole('button',{name:'Data gaps',exact:true}).click();
    await expect(page.getByText(/No recorded sources to check yet/)).toBeVisible();
    await expect(page.getByText('Never imported',{exact:true})).toHaveCount(0);
    await page.route('**/api/v1/portfolio/sync/status',r=>r.fulfill({json:[{provider:'groww',status:'ok',positions_count:2,last_synced_at:'2026-11-19T08:00:00Z'}]}));
    await page.route('**/api/v1/portfolio/portfolios/*/transactions/broker-coverage',r=>r.fulfill({json:{groww:'2020-01-01T00:00:00Z'}}));
    await page.reload();
    await page.getByRole('button',{name:'Data gaps',exact:true}).click();
    await expect(page.getByText('Groww',{exact:true})).toBeVisible();
    await expect(page.getByText(/^GAP/)).toHaveCount(0);
    await expect(page.getByText('NPS',{exact:true})).toHaveCount(0);
});

test('Run menu calls alert evaluation and portfolio analytics instead of market refresh substitutes',async({page})=>{
    await fixture(page);
    let alerts=0,snapshots=0,market=0;
    await page.route('**/api/v1/watchlist/evaluate',r=>{alerts++;return r.fulfill({json:{status:'completed',evaluated:0,results:[]}});});
    await page.route('**/api/v1/portfolio/portfolios/*/snapshot',r=>{if(r.request().method()==='POST')snapshots++;return r.fulfill({json:{market_value:0,cash_balance:null}});});
    await page.route('**/api/v1/market/refresh',r=>{market++;return r.fulfill({json:{status:'queued'}});});
    await page.goto('/watchlist');
    await page.getByRole('button',{name:'Run',exact:true}).click();
    await page.getByRole('button',{name:/Re-evaluate alerts/}).click();
    await expect.poll(()=>alerts).toBe(1);
    await page.goto('/portfolio');
    await page.getByRole('button',{name:'Run',exact:true}).click();
    await page.getByRole('button',{name:/Recompute analytics/}).click();
    await expect.poll(()=>snapshots).toBe(1);expect(market).toBe(0);
});

test('Recommendation lineage loads saved API evidence without claiming a trade executed',async({page})=>{
    await fixture(page);
    const id='b1000000-0000-4000-8000-000000000019';
    await page.route('**/api/v1/recommendation/recommendations*',r=>r.fulfill({json:[{id,ext_id:id,symbol:'AAPL',recommendation_state:'BUY',confidence_score:.8,status:'active',title:'Review Apple',scope:{kind:'asset',ref:'AAPL'},created_at:'2026-11-19T08:00:00Z'}]}));
    await page.route(`**/api/v1/recommendation/recommendations/${id}/lineage`,r=>r.fulfill({json:{recommendation:{id,title:'BUY AAPL',action:'BUY',status:'applied',scope_kind:'asset',scope_ref:'AAPL'},signals:[],saved_evidence:{reasoning:'Saved dated inputs',rules_matched:{observed:true}},transaction:null,outcome:{settlement_status:'recorded_no_outcome',is_success:null,predicted_impact:null,realized_impact:null},calibration:null}}));
    await page.goto('/decisions');
    await page.getByRole('button',{name:'Lineage',exact:true}).click();
    await expect(page.getByText('No execution is linked. Record any actual trade separately in Transactions.',{exact:true})).toBeVisible();
    await page.getByText('Saved rule evidence',{exact:true}).click();
    await expect(page.getByText('Saved dated inputs',{exact:true})).toBeVisible();
});

test('Onboarding sends setup preferences and keeps failed imports visible without creating another portfolio',async({page})=>{
    await page.addInitScript(()=>localStorage.removeItem('aureon.onboarded'));
    let creates=0,payload;
    await page.route('**/api/v1/**',async route=>{
        const req=route.request(),path=new URL(req.url()).pathname;
        if(path==='/api/v1/portfolio/portfolios'&&req.method()==='POST') {creates++;payload=req.postDataJSON();return route.fulfill({json:{id:portfolioId,name:payload.name}});}
        if(path.endsWith('/import'))return route.fulfill({status:422,json:{detail:'Statement format needs review'}});
        return route.fulfill({json:[]});
    });
    await page.goto('/');
    await page.getByPlaceholder('e.g. Long-term Growth',{exact:true}).fill('Retirement research');
    await page.getByRole('button',{name:/US Dollar — USD/}).click();
    await page.getByRole('button',{name:/Retirement.*EPF/}).click();
    await page.getByRole('button',{name:'Continue →',exact:true}).click();
    await page.getByRole('button',{name:'Continue →',exact:true}).click();
    await page.locator('#onb-csv-input').setInputFiles({name:'review.csv',mimeType:'text/csv',buffer:Buffer.from('symbol,quantity,price\nAAPL,1,100\n')});
    await page.getByRole('button',{name:'Continue →',exact:true}).click();
    await page.getByRole('button',{name:'Enter Aureon →',exact:true}).click();
    await expect(page.getByText('Statement format needs review',{exact:true})).toBeVisible();
    expect(payload).toMatchObject({name:'Retirement research',base_currency:'USD',portfolio_type:'retirement'});
    await page.getByRole('button',{name:'Enter Aureon →',exact:true}).click();
    await expect(page.getByText('Statement format needs review',{exact:true})).toBeVisible();
    expect(creates).toBe(1);
});

test('Held asset cards keep missing targets and statement returns unknown',async({page})=>{
    await fixture(page);
    await page.route('**/api/v1/portfolio/portfolios/*/positions',r=>r.fulfill({json:[{id:'statement',symbol:'EPF-COVERAGE',quantity:1,avg_buy_price:100,price:110,price_source:'statement',currency:'INR'}]}));
    await page.route('**/api/v1/assets/batch*',r=>r.fulfill({json:{data:{'EPF-COVERAGE':{asset:{sym:'EPF-COVERAGE',name:'Statement balance',class:'retirement',currency:'INR'}}}}}));
    await page.route('**/api/v1/config/allocation_targets',r=>r.fulfill({status:503,json:{detail:'Targets unavailable'}}));
    await page.goto('/assets');
    await expect(page.getByText('Return unavailable',{exact:true})).toBeVisible();
    await expect(page.getByText(/Target unavailable/)).toBeVisible();
    await expect(page.getByText(/0.0% all-time/)).toHaveCount(0);
});

test('Flow review keeps a failed watchlist save and its name for retry',async({page})=>{
    await fixture(page);let writes=0;
    await page.route('**/api/v1/watchlist/',r=>r.request().method()==='POST'?(writes++,r.fulfill({status:503,json:{detail:'Watchlist service unavailable'}})):r.fulfill({json:[]}));
    await page.goto('/watchlist');await page.getByRole('button',{name:'Create watchlist',exact:true}).click();
    await page.getByRole('textbox',{name:'List name'}).fill('Research retry');await page.getByRole('button',{name:'Create',exact:true}).click();
    await expect(page.getByRole('alert').filter({hasText:'Watchlist service unavailable'})).toBeVisible();
    await expect(page.getByRole('textbox',{name:'List name'})).toHaveValue('Research retry');
    await page.getByRole('button',{name:'Create',exact:true}).click();await expect.poll(()=>writes).toBe(2);
});

test('Flow review preserves unread notifications when an update fails and offers retry',async({page})=>{
    await fixture(page);let fail=true;
    await page.route('**/api/v1/notifications/',r=>r.fulfill({json:[{id:'n1',title:'Saved alert',message:'A recorded price alert',read:false,type:'info',created_at:'2026-11-19T08:00:00Z'}]}));
    await page.route('**/api/v1/notifications/n1/read',r=>fail?r.fulfill({status:503,json:{detail:'Update unavailable'}}):r.fulfill({json:{success:true}}));
    await page.goto('/notifications');await page.getByRole('button',{name:'Mark read',exact:true}).click();
    await expect(page.getByRole('alert').filter({hasText:'Unread state is unchanged'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Mark read',exact:true})).toBeVisible();
    fail=false;await page.getByRole('button',{name:'Retry update',exact:true}).click();
    await expect(page.getByRole('button',{name:'Mark read',exact:true})).toHaveCount(0);
});

test('Flow review recovers portfolio loading and shows an honest unknown-route screen',async({page})=>{
    await fixture(page);let fail=true;
    await page.route('**/api/v1/portfolio/portfolios',r=>fail?r.fulfill({status:503,json:{detail:'Database temporarily unavailable'}}):r.fulfill({json:[{id:portfolioId,name:'Restored test context'}]}));
    await page.goto('/dashboard');await expect(page.getByRole('button',{name:'Retry portfolios',exact:true})).toBeVisible();
    fail=false;await page.getByRole('button',{name:'Retry portfolios',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Start your portfolio',exact:true})).toBeVisible();
    await page.goto('/missing-screen');await expect(page.getByRole('heading',{name:'Page not found',exact:true})).toBeVisible();
    await page.getByRole('link',{name:'Explore markets',exact:true}).click();await expect(page).toHaveURL(/markets$/);
});

test('Flow review shows failed market coverage with retry instead of endless loading',async({page})=>{
    await fixture(page);let fail=true;
    await page.route('**/api/v1/market/context*',r=>fail?r.fulfill({status:503,json:{detail:'Coverage offline'}}):r.fulfill({json:{quoted_assets:2,recent_quotes:2,stale_quotes:0}}));
    await page.goto('/markets');await expect(page.getByRole('button',{name:'Retry coverage',exact:true})).toBeVisible();
    fail=false;await page.getByRole('button',{name:'Retry coverage',exact:true}).click();
    await expect(page.getByText('Assets with observations',{exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Retry coverage',exact:true})).toHaveCount(0);
});

test('Flow review protects a filled transaction drawer and keeps focus inside the top confirmation',async({page})=>{
    await fixture(page);await page.goto('/transactions');await page.getByRole('button',{name:'New transaction',exact:true}).click();
    const drawer=page.getByRole('dialog',{name:'New transaction',exact:true});await expect(drawer).toBeVisible();
    await page.getByPlaceholder('e.g. RELIANCE, NVDA, BTC',{exact:true}).fill('AAPL');
    await drawer.press('Escape');const confirmation=page.getByRole('dialog',{name:'Discard unsaved changes?',exact:true});await expect(confirmation).toBeVisible();
    await page.getByRole('button',{name:'Keep editing',exact:true}).press('Shift+Tab');await expect(confirmation.getByRole('button',{name:'Close',exact:true})).toBeFocused();
    await confirmation.getByRole('button',{name:'Close',exact:true}).press('Shift+Tab');await expect(page.getByRole('button',{name:'Discard changes',exact:true})).toBeFocused();
    await confirmation.press('Escape');await expect(confirmation).toHaveCount(0);
    await expect(page.getByPlaceholder('e.g. RELIANCE, NVDA, BTC',{exact:true})).toHaveValue('AAPL');
});

test('Flow review confirms credential removal and keeps failures recoverable',async({page})=>{
    await fixture(page);let removes=0;
    await page.route('**/api/v1/config/providers',r=>r.fulfill({json:{providers:[{provider_name:'polygon',display_name:'Massive',provider_type:'price',enabled:true,key_names:['api_key'],keys_status:{api_key:true},keys_health:{api_key:'healthy'},config:{},capabilities:['PRICE'],status:'ACTIVE'}]}}));
    await page.route('**/api/v1/config/providers/polygon/keys/api_key',r=>{removes++;return r.fulfill({status:503,json:{detail:'Credential store unavailable'}});});
    await page.goto('/settings#provider-list');const row=page.getByTestId('provider-row-polygon');
    await row.getByRole('button',{name:'Manage connection',exact:true}).click();
    await row.getByRole('button',{name:'Remove Massive API Key',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Remove Massive credential?',exact:true});await expect(dialog).toBeVisible();expect(removes).toBe(0);
    await dialog.getByRole('button',{name:'Cancel',exact:true}).click();expect(removes).toBe(0);
    await row.getByRole('button',{name:'Remove Massive API Key',exact:true}).click();
    await dialog.getByRole('button',{name:'Remove credential',exact:true}).click();
    await expect(dialog.getByRole('alert')).toContainText('Credential store unavailable');expect(removes).toBe(1);
});

test('Flow review copies reviewed sector constituents through one atomic basket API',async({page})=>{
    await fixture(page);let saved,legacy=0;
    await page.route('**/api/v1/market/sectors/Technology',r=>r.fulfill({json:{id:'technology-sector',name:'Technology',constituents:[{sym:'AAPL',name:'Apple',weight:1}],fundamentals:{}}}));
    await page.route('**/api/v1/market/themes',r=>{saved=r.request().postDataJSON();return r.fulfill({status:201,json:{id:'custom-flow-test'}});});
    await page.route('**/api/v1/market/themes/*/fork',r=>{legacy++;return r.fulfill({status:404,json:{detail:'Missing theme identity'}});});
    await page.goto('/markets/sectors/Technology');await page.getByText('More',{exact:true}).click();
    await page.getByRole('button',{name:'Fork basket',exact:true}).click();await expect(page.getByRole('dialog',{name:'Fork basket',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Save Fork',exact:true}).click();
    await expect(page).toHaveURL(/markets\/themes\/custom-flow-test$/);expect(saved.weights).toEqual({AAPL:1});expect(legacy).toBe(0);
});

 test('Flow review retains profile edits across navigation and confirms explicit discard',async({page})=>{
    await fixture(page);await page.goto('/settings#profile');
    const first=page.getByRole('textbox',{name:'First name',exact:true});await first.fill('Retained draft');
    await page.getByRole('navigation',{name:'Settings sections'}).getByRole('button',{name:'Connections',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Discard unsaved profile changes?',exact:true});await expect(dialog).toBeVisible();
    await dialog.getByRole('button',{name:'Keep editing',exact:true}).click();await expect(first).toHaveValue('Retained draft');
    await page.getByRole('button',{name:'Markets',exact:true}).click();await page.getByRole('button',{name:'Settings',exact:true}).click();
    await expect(page.getByRole('textbox',{name:'First name',exact:true})).toHaveValue('Retained draft');
 });

test('Basket equalization keeps seven constituents at exactly 100 percent',async({page})=>{
    await fixture(page);let saved;
    const symbols=['AAPL','MSFT','NVDA','GOOGL','META','AMZN','TSLA'];
    await page.route('**/api/v1/market/sectors/Technology',r=>r.fulfill({json:{id:'technology-sector',name:'Technology',constituents:symbols.map(sym=>({sym,name:sym})),fundamentals:{}}}));
    await page.route('**/api/v1/market/themes',r=>{saved=r.request().postDataJSON();return r.fulfill({status:201,json:{id:'custom-rounded-test'}});});
    await page.goto('/markets/sectors/Technology');await page.getByText('More',{exact:true}).click();await page.getByRole('button',{name:'Fork basket',exact:true}).click();
    await page.getByRole('button',{name:'Equalize',exact:true}).click();await page.getByRole('button',{name:'Save Fork',exact:true}).click();
    await expect(page).toHaveURL(/markets\/themes\/custom-rounded-test$/);expect(Object.values(saved.weights).reduce((a,b)=>a+b,0)).toBeCloseTo(1,10);expect(Object.keys(saved.weights)).toHaveLength(7);
});

test('Reliability review displays valid saved analysis alongside a legacy-record warning',async({page})=>{
    const state=await fixture(page);
    await page.route('**/api/v1/analytics/ai/single/AAPL*',r=>r.fulfill({json:{status:'completed',data:analysis,history:[analysis],warnings:[{record_id:'legacy-fixture',code:'SAVED_ANALYSIS_SCHEMA_MISMATCH'}]}}));
    await page.goto('/assets/AAPL');const panel=page.locator('#section-ai');
    await expect(panel.getByText(/Some older analysis records need a schema review/)).toBeVisible();await expect(panel.getByText(analysis.take,{exact:true})).toBeVisible();expect(state.posts).toBe(0);
});

test('Reliability review keeps unavailable cash and health unknown on the dashboard',async({page})=>{
    await fixture(page);
    await page.route('**/api/v1/portfolio/portfolios/*/positions',r=>r.fulfill({json:[{id:'holding-fixture',symbol:'AAPL',quantity:1,avg_buy_price:90,price:100,currency:'USD',wallet:'spot',price_source:'market'}]}));
    await page.route('**/api/v1/assets/batch*',r=>r.fulfill({json:{data:{AAPL:{asset:{sym:'AAPL',name:'Apple',class:'stocks',price:100,currency:'USD'},signal:null}}}}));
    await page.route('**/api/v1/intelligence/cash-opportunities*',r=>r.fulfill({json:{cash_balance:null,cash_ratio:null,suggestions:[],unavailable_reason:'Verified cash is unavailable.'}}));
    await page.route('**/api/v1/intelligence/portfolio-health?*',r=>r.fulfill({json:{investor_health_score:null,position_count:1,unavailable_reason:'Valuation inputs are missing.'}}));
    await page.goto('/dashboard');await page.getByText('Portfolio health, allocation and goals',{exact:true}).click();
    await expect(page.getByText('Verified cash is unavailable.',{exact:true})).toBeVisible();await expect(page.getByText('Valuation inputs are missing.',{exact:true})).toBeVisible();await expect(page.getByText('Cash is within normal range.',{exact:true})).toHaveCount(0);
});

test('monitoring isolates unavailable panels and shows real paginated events',async({page})=>{
    await fixture(page);let eventReads=0;
    await page.route('**/api/v1/monitoring/**',route=>{
        const url=new URL(route.request().url()),path=url.pathname;
        if(path.endsWith('/providers'))return route.fulfill({status:503,json:{detail:'Unavailable'}});
        if(path.endsWith('/dependencies'))return route.fulfill({json:{postgresql:'healthy',ai_worker:'not required'}});
        if(path.endsWith('/transactions/integrity'))return route.fulfill({json:{status:'empty',message:'No transactions available.'}});
        if(path.endsWith('/positions/quote-integrity'))return route.fulfill({json:{status:'empty',message:'No positions available to check.'}});
        if(path.endsWith('/api-activity'))return route.fulfill({json:{retained:1,capacity:200,capture_started_at:'2026-11-20T00:00:00Z',summary:{failed:1,rejected:0,aborted:0},events:[{request_id:'trace-test',timestamp:'2026-11-20T00:01:00Z',method:'GET',route:'/api/v1/assets/:symbol',status:502,duration_ms:120,aborted:false}]}});
        if(path.endsWith('/observability')){eventReads++;const next=Number(url.searchParams.get('offset'))>0;return route.fulfill({json:{events:[{event_id:next?'second':'first',source:'job_log',timestamp:'2026-11-20T00:00:00Z',summary:next?'Second saved event':'First saved event',detail:{status:'FAILED'}}],pagination:{has_more:!next}}});}
        return route.fulfill({json:[]});
    });
    await page.goto('/settings#monitoring');
    await expect(page.getByRole('alert')).toContainText('Providers unavailable');
    await expect(page.getByRole('region',{name:'Account reconciliation'})).toContainText('No transactions available.');
    await expect(page.getByText('No positions available to check.',{exact:true})).toBeVisible();
    await expect(page.getByText('not required',{exact:true})).toHaveClass(/neutral/);
    await expect(page.getByText('trace-test',{exact:true})).toBeVisible();
    await expect(page.getByText('First saved event',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Next events',exact:true}).click();
    await expect(page.getByText('Second saved event',{exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Next events',exact:true})).toBeDisabled();
    expect(eventReads).toBe(2);
});

test('account reconciliation exposes issue counts, quantity coverage and bounded record samples',async({page})=>{
    await fixture(page);
    await page.route('**/api/v1/monitoring/**',r=>r.fulfill({status:503,json:{detail:'Unavailable'}}));
    await page.route('**/api/v1/monitoring/transactions/integrity',r=>r.fulfill({json:{
        status:'review_needed',message:'Review the flagged records against their source evidence.',
        verification_metrics:{transaction_count:8,position_count:3,import_count:1,quantity_groups_checked:2,positions_with_quantity_basis:2},
        findings:[{code:'duplicate_group',label:'Possible duplicate groups',reason:'Compare the original fills.',count:2,sample_ids:['00000000-0000-4000-8000-000000000001']}]
    }}));
    await page.goto('/settings#monitoring');
    const panel=page.getByRole('region',{name:'Account reconciliation'});
    await expect(panel).toContainText('Transactions 8 · Positions 3 · Imports 1');
    await expect(panel).toContainText('Positions with a comparable quantity basis · 2 of 3');
    await panel.getByText('Possible duplicate groups (2)',{exact:true}).click();
    await expect(panel.getByText('Compare the original fills.',{exact:true})).toBeVisible();
    await expect(panel.getByText('00000000-0000-4000-8000-000000000001',{exact:true})).toBeVisible();
    await page.route('**/api/v1/monitoring/transactions/integrity',r=>r.fulfill({json:{
        status:'no_findings',message:'The checks found no discrepancies in the saved records they could compare.',
        verification_metrics:{transaction_count:8,position_count:3,import_count:1,quantity_groups_checked:2,positions_with_quantity_basis:2},
        findings:[]
    }}));
    await page.locator('.monitoring-section').getByRole('button',{name:'Refresh',exact:true}).click();
    await expect(panel.getByText('no findings',{exact:true})).toBeVisible();
    await expect(panel.getByText('Possible duplicate groups (2)',{exact:true})).toHaveCount(0);
});

test('unavailable observability is not shown as an empty history',async({page})=>{
    await fixture(page);
    await page.route('**/api/v1/monitoring/**',route=>route.fulfill({status:503,json:{detail:'Unavailable'}}));
    await page.goto('/settings#monitoring');
    await expect(page.getByRole('region',{name:'Account reconciliation'}).getByRole('alert')).toContainText('Account reconciliation unavailable');
    await expect(page.getByText('Event history unavailable.',{exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Retry event history',exact:true})).toBeVisible();
    await expect(page.getByText('No saved events match these filters.',{exact:true})).toHaveCount(0);
});

test('portfolio trends leave missing observations as gaps and show the valuation basis', async ({page})=>{
    await fixture(page);
    const points = [
        {date:'2026-11-16',investor_health_score:40},
        {date:'2026-11-17',investor_health_score:null,unavailable_reason:'Historical holdings are incomplete for XYZ.'},
        {date:'2026-11-18',investor_health_score:65},
    ].map(p=>({...p,methodology:'Dated holdings and observed prices.'}));
    await page.route('**/api/v1/intelligence/portfolio-health/trend*',r=>r.fulfill({json:points}));
    await page.route('**/api/v1/intelligence/diversification/trend*',r=>r.fulfill({json:points.map(p=>({...p,diversification_score:null,unavailable_reason:'Historical FX is missing.'}))}));
    await page.goto('/portfolio');
    await expect(page.getByText('2 of 3 days valued')).toBeVisible();
    const chart=page.locator('svg').filter({has:page.locator('text').filter({hasText:'Nov 16'})});
    expect(await chart.locator('path').getAttribute('d')).toMatch(/^M[^L]+M[^L]+$/);
    await expect(page.getByText('Historical holdings are incomplete for XYZ.',{exact:true})).toBeVisible();
    await expect(page.getByText('Dated holdings and observed prices.',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Diversification',exact:true}).click();
    await expect(page.getByText('Historical FX is missing.',{exact:true})).toBeVisible();
    await expect(page.getByText('2 of 3 days valued')).toHaveCount(0);
});

test('Settings downloads the backup JSON and shows legacy restore warnings during preview',async({page})=>{
    await fixture(page);
    const json=JSON.stringify({version:'4.0.0',exported_at:'2026-11-20T12:00:00Z',sections:{}});
    await page.route('**/api/v1/portfolio/backup',route=>route.fulfill({
        contentType:'application/json',body:json,
        headers:{'content-disposition':'attachment; filename="aureon-fixture.json"','x-backup-receipt':'test-only-receipt'},
    }));
    await page.goto('/settings#export');
    const downloading=page.waitForEvent('download');
    await page.getByRole('button',{name:'Export JSON backup'}).click();
    const download=await downloading;
    expect(download.suggestedFilename()).toBe('aureon-fixture.json');
    const stream=await download.createReadStream();
    const chunks=[];
    for await (const chunk of stream) chunks.push(chunk);
    expect(Buffer.concat(chunks).toString('utf8')).toBe(json);
    await expect(page.getByText('Download started — aureon-fixture.json')).toBeVisible();

    const warning='Version 3 omits recorded positions and source valuations.';
    await page.route('**/api/v1/portfolio/restore?confirm=false',route=>route.fulfill({
        json:{status:'dry_run',portfolios_count:0,transactions_count:0,portfolios_to_replace:[],warnings:[warning]},
    }));
    await page.goto('/settings#restore');
    await page.locator('input[type=file]').setInputFiles({
        name:'legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({version:'3.0.0',portfolios:[]})),
    });
    await expect(page.getByText(warning)).toBeVisible();
});
