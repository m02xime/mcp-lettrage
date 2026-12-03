// USD per million tokens (Anthropic first-party API rates, checked 2026-12).
// Cache writes use the 5-minute TTL rate (1.25 × input).
export interface Tarif { input: number; output: number; cacheRead: number; cacheWrite: number }

export const TARIFS: Record<string, Tarif> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

export interface Usage { input: number; output: number; cacheRead: number; cacheWrite: number }

export const usageVide = (): Usage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

export function cout(model: string, u: Usage): number | null {
  const t = TARIFS[model];
  if (!t) return null;
  return (u.input * t.input + u.output * t.output + u.cacheRead * t.cacheRead + u.cacheWrite * t.cacheWrite) / 1e6;
}
