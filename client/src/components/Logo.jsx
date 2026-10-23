// The CrawlQ mark (public/crawlq-logo.svg) as a component, so it takes the theme's color via currentColor.
export default function Logo({ className = 'brand-mark' }) {
    return (
        <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
            <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                <path
                    d="M30 30 L30.00 11.00 M30 30 L46.45 20.50 M30 30 L46.45 39.50 M30 30 L30.00 49.00 M30 30 L13.55 39.50 M30 30 L13.55 20.50"
                    strokeWidth="1.8"
                />
                <path
                    d="M30.00 20.50 Q32.95 24.90 38.23 25.25 Q35.89 30.00 38.23 34.75 Q32.95 35.10 30.00 39.50 Q27.05 35.10 21.77 34.75 Q24.11 30.00 21.77 25.25 Q27.05 24.90 30.00 20.50"
                    strokeWidth="1.8"
                />
                <path
                    d="M30.00 11.00 Q36.84 18.15 46.45 20.50 Q43.68 30.00 46.45 39.50 Q36.84 41.85 30.00 49.00 Q23.16 41.85 13.55 39.50 Q16.32 30.00 13.55 20.50 Q23.16 18.15 30.00 11.00 Z"
                    strokeWidth="4.6"
                />
                <path d="M30 30 L55.98 45.00" strokeWidth="4.6" />
            </g>
        </svg>
    )
}
