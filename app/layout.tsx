import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Talking with Margaret: a care conversation practice",
  description:
    "A voice role-play for care students: help Margaret, a fictional 82-year-old resident, with a shower she doesn't want, and get feedback on communication, consent and dignity.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB">
      <body>
        {children}
        <footer className="demo-banner">Demo prototype: uses no real student or resident data.</footer>
      </body>
    </html>
  );
}
