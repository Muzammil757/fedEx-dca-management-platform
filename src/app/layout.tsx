import type { Metadata } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider } from "@/lib/auth/auth-context";
import { AppDataProvider } from "@/lib/data/app-data-context";

export const metadata: Metadata = {
  title: "DCA Case Management Platform | Enterprise Debt Recovery",
  description: "Centralized, intelligent debt recovery and governance platform for managing overdue accounts handled by external DCAs",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">
        <AuthProvider>
          <AppDataProvider>
            {children}
          </AppDataProvider>
        </AuthProvider>
        <Toaster richColors position="top-right" />
      </body>
    </html>
  );
}
