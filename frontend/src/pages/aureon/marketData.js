/* Aureon — formatter utilities shared across Markets, Terminal, Watchlist, etc. */

// Without an observed FX table only same-currency amounts can be displayed.
export const FX_PER_INR = { INR: 1 };

export const CURRENCY_META = {
    INR: { code: 'INR', symbol: '₹',   name: 'Indian Rupee',   locale: 'en-IN', dp: 2 },
    USD: { code: 'USD', symbol: '$',    name: 'US Dollar',      locale: 'en-US', dp: 2 },
    EUR: { code: 'EUR', symbol: '€',    name: 'Euro',           locale: 'en-DE', dp: 2 },
    GBP: { code: 'GBP', symbol: '£',    name: 'Pound Sterling', locale: 'en-GB', dp: 2 },
    AED: { code: 'AED', symbol: 'د.إ',  name: 'UAE Dirham',     locale: 'en-AE', dp: 2 },
    JPY: { code: 'JPY', symbol: '¥',    name: 'Japanese Yen',   locale: 'ja-JP', dp: 0 },
};

export const SUPPORTED_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'JPY'];

export const getActiveCurrency = () => {
    const c = typeof window !== 'undefined' ? window.__aureonCurrency : undefined;
    return SUPPORTED_CURRENCIES.includes(c) ? c : 'INR';
};

const _rate = (from, to, rates) => {
    if (from === to) return 1;
    const r = rates || (typeof window !== "undefined" ? window.__aureonFxRates : null) || FX_PER_INR;
    return Number.isFinite(r[to]) && r[to] > 0 && Number.isFinite(r[from]) && r[from] > 0 ? r[to] / r[from] : NaN;
};

/* Converts an amount from one currency to another using the same rate table
   fmtMoneyWith uses — for normalizing values to one currency before summing
   across holdings that aren't all natively priced the same way. */
export const convert = (n, from, to, rates) => n * _rate(from, to, rates);

/* Pure formatter — accepts explicit toCcy and live rates. Used by useFmtMoney hook. */
export const fmtMoneyWith = (n, sourceCcy = 'INR', toCcy = 'INR', rates = null, opts = {}) => {
    if (n == null || !isFinite(n)) return '—';
    const converted = n * _rate(sourceCcy, toCcy, rates);
    if (!Number.isFinite(converted)) return '—';
    const m = CURRENCY_META[toCcy] || CURRENCY_META.INR;
    const sign = converted < 0 ? '−' : '';
    const a = Math.abs(converted);
    const dp = opts.dp ?? m.dp;

    if (opts.compact) {
        if (toCcy === 'INR') {
            if (a >= 1e7) return sign + m.symbol + (a / 1e7).toFixed(2).replace(/\.?0+$/, '') + ' Cr';
            if (a >= 1e5) return sign + m.symbol + (a / 1e5).toFixed(2).replace(/\.?0+$/, '') + ' L';
            if (a >= 1e3) return sign + m.symbol + (a / 1e3).toFixed(1).replace(/\.?0+$/, '') + 'K';
        } else if (toCcy === 'JPY') {
            if (a >= 1e9) return sign + m.symbol + Math.round(a / 1e9) + 'B';
            if (a >= 1e6) return sign + m.symbol + Math.round(a / 1e6) + 'M';
            if (a >= 1e3) return sign + m.symbol + Math.round(a / 1e3) + 'K';
        } else {
            if (a >= 1e9) return sign + m.symbol + (a / 1e9).toFixed(2) + 'B';
            if (a >= 1e6) return sign + m.symbol + (a / 1e6).toFixed(1) + 'M';
            if (a >= 1e3) return sign + m.symbol + (a / 1e3).toFixed(1) + 'K';
        }
    }
    return sign + m.symbol + a.toLocaleString(m.locale, { minimumFractionDigits: dp, maximumFractionDigits: dp });
};

/* Non-reactive fallback — reads window global. Use useFmtMoney() hook in components. */
export const fmtMoney = (n, sourceCcy = 'INR', opts = {}) =>
    fmtMoneyWith(n, sourceCcy, getActiveCurrency(), null, opts);

export const fmtINR = (n, opts = {}) => fmtMoneyWith(n, 'INR', getActiveCurrency(), null, opts);
export const fmtUSD = (n, opts = {}) => fmtMoneyWith(n, 'USD', getActiveCurrency(), null, opts);
