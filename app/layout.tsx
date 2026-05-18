import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "labelaudio",
  description: "DAW-like multi-channel audio labeling tool"
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="light">
      <body>{children}</body>
    </html>
  );
}
