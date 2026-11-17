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
    await page.getByRole('button',{name:/^MSFT MSFT fixture/}).click();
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
