"use client";
// Pilot metrics per client: how often posts are approved, how much reviewers change, and what each post costs.
import { useEffect, useState } from "react";
import { api } from "../api";

type Row = { client: string; posts: number; decided: number; approved: number; approval_rate: number | null;
  approved_untouched: number; edit_share: number | null; tokens_per_post: number; usd_per_post: number };

const pct = (x: number | null, d = 0) => (x === null ? "–" : `${(x * 100).toFixed(d)}%`);
const cell = { padding: "4px 8px", borderBottom: "1px solid #ddd", textAlign: "right" as const };

export default function Metrics() {
  const [days, setDays] = useState(30);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { api<Row[]>(`/metrics?days=${days}`).then((r) => { setRows(r); setError(""); }, (e) => setError(String(e))); }, [days]);

  return (
    <main>
      <h1>Pilot metrics</h1>
      <p>
        <label htmlFor="days">Period </label>
        <select id="days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {[7, 30, 90].map((d) => <option key={d} value={d}>last {d} days</option>)}
        </select>
      </p>
      {error && <p role="alert" style={{ color: "crimson" }}>{error}</p>}
      {rows.length === 0 ? <p>No posts written in this period yet.</p> : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead>
              <tr>
                <th style={{ ...cell, textAlign: "left" }}>Client</th>
                <th style={cell}>Posts</th>
                <th style={cell}>Decided</th>
                <th style={cell}>Approval rate</th>
                <th style={cell}>Approved untouched</th>
                <th style={cell}>Words changed</th>
                <th style={cell}>Tokens / post</th>
                <th style={cell}>$ / post</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.client}>
                  <td style={{ ...cell, textAlign: "left" }}>{r.client}</td>
                  <td style={cell}>{r.posts}</td>
                  <td style={cell}>{r.decided}</td>
                  <td style={cell}>{pct(r.approval_rate)}</td>
                  <td style={cell}>{r.approved_untouched} of {r.approved}</td>
                  <td style={cell}>{pct(r.edit_share, 1)}</td>
                  <td style={cell}>{r.tokens_per_post.toLocaleString()}</td>
                  <td style={cell}>${r.usd_per_post.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p><small>Approval rate counts approved posts out of those approved or rejected. Words changed is the average share
        of words a reviewer altered between the agents' last version and the approved one.</small></p>
    </main>
  );
}
