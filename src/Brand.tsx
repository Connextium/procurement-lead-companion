export default function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`brand work-companion-brand ${compact ? "brand-compact" : ""}`}
    >
      <div className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" fill="none">
          <path
            d="m5 11 4 13 7-13 7 13 4-13M8 7h16"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      <div>
        Work Companion<span>By Procurement Lead AI</span>
      </div>
    </div>
  );
}
