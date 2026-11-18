export const isIndexAsset = asset => asset?.class === 'index' || asset?.assetClass === 'index' || (asset?.sym || asset?.ticker || '').startsWith('^');
export function formatAssetPrice(value, asset, money) {
    if (value == null || !Number.isFinite(Number(value))) return '—';
    return isIndexAsset(asset) ? `${Number(value).toLocaleString(undefined,{maximumFractionDigits:2})} pts` : money(Number(value),asset?.currency || (asset?.region === 'IN' ? 'INR' : 'USD'));
}
export function formatDuration(milliseconds) {
    if (milliseconds == null || !Number.isFinite(Number(milliseconds))) return '—';
    if (milliseconds < 1000) return '<1s';
    const seconds = Math.round(milliseconds/1000);
    return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds/60)}m ${seconds%60}s`;
}
