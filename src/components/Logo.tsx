export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 1024 1024" className={className} role="img" aria-label="PDF Manager">
      <defs>
        <linearGradient id="pdfm-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#38bdf8" />
          <stop offset="0.55" stopColor="#0ea5e9" />
          <stop offset="1" stopColor="#075985" />
        </linearGradient>
        <linearGradient id="pdfm-paper" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#e8f5ff" />
        </linearGradient>
        <linearGradient id="pdfm-fold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#bae6fd" />
          <stop offset="1" stopColor="#7dd3fc" />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="1024" height="1024" rx="224" fill="url(#pdfm-bg)" />
      <rect x="324" y="230" width="444" height="600" rx="56" fill="#043b57" opacity="0.28" />
      <path
        d="M380 212 H612 L768 368 V756 A56 56 0 0 1 712 812 H380 A56 56 0 0 1 324 756 V268 A56 56 0 0 1 380 212 Z"
        fill="url(#pdfm-paper)"
      />
      <path d="M612 212 L768 368 L612 368 Z" fill="url(#pdfm-fold)" />
      <rect x="380" y="330" width="132" height="26" rx="13" fill="#0ea5e9" />
      <rect x="380" y="404" width="268" height="26" rx="13" fill="#cbd5e1" />
      <rect x="380" y="464" width="268" height="26" rx="13" fill="#cbd5e1" />
      <rect x="380" y="524" width="268" height="26" rx="13" fill="#cbd5e1" />
      <rect x="380" y="584" width="176" height="26" rx="13" fill="#cbd5e1" />
    </svg>
  );
}
