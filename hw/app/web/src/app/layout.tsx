import type { ReactNode } from "react";
import NavBar from "@/components/NavBar";
import BuildStamp from "@/components/BuildStamp";

export const dynamic = "force-dynamic";

export const metadata = { title: "InvoiceFlow" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="th">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: "0 auto", padding: "0 16px", maxWidth: 1600 }}>
        <NavBar />
        {children}
        <BuildStamp />
      </body>
    </html>
  );
}
