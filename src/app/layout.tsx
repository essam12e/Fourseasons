import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans_Arabic, Tajawal } from "next/font/google";
import "./globals.css";
import { seo } from "@/data/site";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://four-seasons-trading.com";

const ibmPlexArabic = IBM_Plex_Sans_Arabic({
  variable: "--font-ibm-plex-arabic",
  subsets: ["arabic", "latin"],
  weight: ["300", "400", "500", "600", "700"],
  display: "swap",
});

const tajawal = Tajawal({
  variable: "--font-tajawal",
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "700", "800"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: seo.title,
  description: seo.description,
  keywords: seo.keywords,
  applicationName: "شركة أربع مواسم للتجارة المحدودة",
  authors: [{ name: "شركة أربع مواسم للتجارة المحدودة" }],
  creator: "شركة أربع مواسم للتجارة المحدودة",
  publisher: "شركة أربع مواسم للتجارة المحدودة",
  alternates: {
    canonical: "/",
  },
  icons: {
    icon: "/favicon.ico",
    shortcut: "/favicon.ico",
    apple: "/logo.png",
  },
  openGraph: {
    title: "شركة أربع مواسم للتجارة المحدودة",
    description:
      "حلول توريد غذائي موثوقة للقطاع التجاري تشمل الخضار والفواكه والمواد الغذائية.",
    type: "website",
    locale: "ar_SA",
    siteName: "شركة أربع مواسم للتجارة المحدودة",
    images: [
      {
        url: "/images/hero/og-image.jpg",
        width: 1200,
        height: 630,
        alt: "شركة أربع مواسم للتجارة المحدودة",
      },
      {
        url: "/logo.png",
        width: 512,
        height: 512,
        alt: "شعار شركة أربع مواسم للتجارة المحدودة",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "شركة أربع مواسم للتجارة المحدودة",
    description:
      "توريد أغذية وخضار وفواكه ومواد غذائية للقطاع التجاري في جدة.",
    images: ["/images/hero/og-image.jpg"],
  },
  robots: {
    index: true,
    follow: true,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  themeColor: "#5DBB1F",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="ar"
      dir="rtl"
      className={`${ibmPlexArabic.variable} ${tajawal.variable}`}
    >
      <body>{children}</body>
    </html>
  );
}
