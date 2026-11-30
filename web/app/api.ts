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
