import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "WAKEFIELD — SAR Research Observatory",
  description: "Reading motion through the ocean’s surface.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
