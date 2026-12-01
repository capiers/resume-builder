import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";
import { Sidebar } from "@/components/sidebar";
import { ProfileProvider } from "@/components/profile-context";

export const metadata: Metadata = {
  title: "Resume Intelligence",
  description:
    "Build a grounded profile from your resume, get an executive-grade critique, and tailor a resume to a target role without inventing facts.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body>
        <ProfileProvider>
          <div className="shell">
            <Sidebar />
            <main className="main">{children}</main>
          </div>
        </ProfileProvider>
      </body>
    </html>
  );
}
