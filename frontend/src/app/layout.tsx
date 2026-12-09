import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import "katex/dist/katex.min.css";
import "highlight.js/styles/github-dark.css";
import { ThemeProvider } from "@/lib/theme-context";
import { AuthProvider } from "@/lib/auth-context";
import { WorkspaceProvider } from "@/lib/workspace-context";
import NotificationBridge from "@/components/NotificationBridge";
import BrowserNotificationPrompt from "@/components/BrowserNotificationPrompt";
import SystemSidebar from "@/components/SystemSidebar";
import FloatingCeoChat from "@/components/FloatingCeoChat";
import { WsProvider } from "@/lib/ws-context";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

const productTitle = "MaverNote | ADHD-friendly AI Workspace & LifeOS";
const productDescription = "A self-hosted AI Workspace and ADHD-friendly LifeOS. Turn notes into tasks, focus on your next step, and organize work and everyday life.";

export const metadata: Metadata = {
  title: productTitle,
  description: productDescription,
  openGraph: {
    title: productTitle,
    description: productDescription,
    type: 'website',
    siteName: 'MaverNote',
  },
  manifest: '/manifest.json',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'MaverNote' },
  icons: {
    icon: [{ url: '/favicon.svg', type: 'image/svg+xml' }],
    shortcut: '/favicon.svg',
    apple: '/icon-192.png',
  },
};

export const viewport: Viewport = {
  themeColor: '#007aff',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} h-full`}
      suppressHydrationWarning
    >
      <body
        className="h-full antialiased"
        style={{ fontFamily: "var(--font-inter), -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Helvetica Neue', sans-serif" }}
        suppressHydrationWarning
      >
        <ThemeProvider>
          <AuthProvider>
            <WsProvider>
              <WorkspaceProvider>
                <NotificationBridge />
                <BrowserNotificationPrompt />
                <SystemSidebar />
                {children}
                <FloatingCeoChat />
              </WorkspaceProvider>
            </WsProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
