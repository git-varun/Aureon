/** Small bounded cache with one in-flight request per key. Failures are never cached. */
export class RequestCache<T> {
  private values = new Map<string, { expires: number; value: T }>();
  private pending = new Map<string, Promise<T>>();
  constructor(private ttlMs: number, private limit = 100) {}
  clear(): void { this.values.clear(); this.pending.clear(); }
  async get(key: string, load: () => Promise<T>): Promise<T> {
    const cached = this.values.get(key);
    if (cached && cached.expires > Date.now()) return cached.value;
    const pending = this.pending.get(key);
    if (pending) return pending;
    const request = load().then(value => {
      if (this.values.size >= this.limit) this.values.delete(this.values.keys().next().value!);
      this.values.set(key, { expires: Date.now() + this.ttlMs, value });
      return value;
    }).finally(() => { this.pending.delete(key); });
    this.pending.set(key, request);
    return request;
  }
}
