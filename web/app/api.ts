// Tiny fetch wrapper: JSON in/out, throws the API's error detail.
export async function api<T = any>(path: string, body?: object, method = body ? "POST" : "GET"): Promise<T> {
  const r = await fetch(`/api${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    const d = data?.detail;
    throw new Error(typeof d === "string" ? d : d ? JSON.stringify(d) : `${r.status} ${r.statusText}`);
  }
  return data;
}

export type BrandKit = {
  voice: string; audience: string; topics: string[]; banned_words: string[];
  dos: string[]; donts: string[]; confirmed_at: string | null;
};
export type Workspace = { id: string; name: string; url: string; brand_kit: BrandKit };

export const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export type Dashboard = {
  days: number;
  runs: Record<"running" | "waiting" | "done" | "failed", number>;
  items: Record<string, number>;
  channels: Record<string, Record<string, number>>;
  daily: { date: string; runs: number; posts: number; approved: number; rejected: number; tokens: number; cost_usd: number }[];
  agents: { agent: string; steps: number; avg_ms: number; total_ms: number; tokens: number; cost_usd: number }[];
  scores: { first: number[]; final: number[]; rubric: Record<string, number>; avg_rounds: number | null };
  upcoming: { id: string; run_id: string; title: string; channel: string; client: string; scheduled_at: string }[];
  totals: { tokens: number; cost_usd: number; agent_ms: number };
};
export type RunRow = { id: string; status: string; created_at: string; client: string; niche: string; channels: string[];
  posts: number; to_review: number; approved: number; cost_usd: number };
