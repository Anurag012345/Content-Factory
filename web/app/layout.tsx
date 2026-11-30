export const metadata = { title: "Content Factory" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", maxWidth: 880, margin: "2rem auto", padding: "0 1rem", lineHeight: 1.45 }}>
        <nav style={{ display: "flex", gap: 16, marginBottom: 16 }}>
          <strong>Content Factory</strong>
          <a href="/">Runs</a>
          <a href="/workspaces">Clients</a>
          <a href="/metrics">Metrics</a>
        </nav>
        {children}
      </body>
    </html>
  );
}
