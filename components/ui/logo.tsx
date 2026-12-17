/** The house-with-swap-arrows mark and the "Chore Swap" wordmark. */
export function Logo({ wordmarkClassName = "" }: { wordmarkClassName?: string }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true" className="flex-none">
        <path
          d="M17 2.5 31 13v14a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V13z"
          fill="#17634F"
          stroke="#17634F"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M13 14 9.5 17.5 13 21M9.5 17.5H22M21 20l3.5 3.5L21 27M24.5 23.5H12"
          transform="translate(0 -1.5)"
          fill="none"
          stroke="#DDF189"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className={`text-lg font-extrabold tracking-[-0.025em] ${wordmarkClassName}`}>Chore Swap</span>
    </span>
  );
}
