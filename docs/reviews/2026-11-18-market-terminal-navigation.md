# Market to Terminal asset selection

Market index cards passed display labels (NIFTY 50) instead of canonical tickers (^NSEI). They now use the API's canonical symbol. Explorer and mover links encode symbols and carry the selected catalog record through router state. Terminal includes that matching record when it is outside the initial catalog page, so navigation does not require a second successful search. Router state is used only when its symbol matches the URL; direct links retain catalog resolution.

Verified locally by selecting ACMESOLAR.NS in Market Explorer and observing its name, quote, chart and technical indicators in Terminal. Screenshot: workspace review-evidence/market-navigation/selected-asset.png.

Validation: all 15 browser regression tests passed, including canonical index navigation and an explorer asset outside the initial Terminal page with search unavailable. Frontend build and targeted ESLint passed. Existing Vite/Node version warning remains; build succeeds.
