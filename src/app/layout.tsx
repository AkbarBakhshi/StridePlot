import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import { ThemeProvider } from 'next-themes'
import { SpeedInsights } from '@vercel/speed-insights/next';

import './globals.css'

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' })

const title = 'StridePlot | Plan runs in plain words'
const description = 'Describe your run in plain English. Get a GPS-ready route.'

// The social card image is `opengraph-image.jpg` beside this file (a real route in the app, with
// its alt text in `opengraph-image.alt.txt`); Next adds its og:image and twitter:image tags, made
// absolute with `metadataBase`.
export const metadata: Metadata = {
  metadataBase: new URL('https://www.strideplot.com'),
  title,
  description,
  openGraph: {
    type: 'website',
    siteName: 'StridePlot',
    url: '/',
    title,
    description,
  },
  twitter: {
    card: 'summary_large_image',
    title,
    description,
  },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`${inter.variable} antialiased`} suppressHydrationWarning>
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem>
          {children}
        </ThemeProvider>
        <SpeedInsights />
      </body>
    </html>
  )
}
