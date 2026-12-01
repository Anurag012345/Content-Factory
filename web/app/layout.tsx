import "./globals.css";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import { Nav } from "./_components/nav";

export const metadata = {
  title: "Content Factory",
  description: "Multi-agent content calendar: research, plan, write, review and publish, with a person approving each step.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="grain min-h-[100dvh] md:flex">
        <Nav />
        <div className="min-w-0 flex-1">
          <div className="mx-auto w-full max-w-[1400px] px-4 py-8 md:px-10 md:py-12">{children}</div>
        </div>
      </body>
    </html>
  );
}
