/** The display name explains the instrument; its canonical symbol remains visible. */
export default function AssetIdentity({name, symbol}) {
    return (
        <span className="asset-identity">
            <strong title={name || symbol}>{name || symbol}</strong>
            {name && name !== symbol && <span className="asset-identity-code" title={symbol}>{symbol}</span>}
        </span>
    );
}
