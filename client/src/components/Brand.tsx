import type { ReactElement } from "react";

export function Brand(): ReactElement {
  return (
    <span className="inline-flex items-center gap-2 font-display text-[21px] font-semibold tracking-tight">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" strokeWidth="2" aria-hidden="true">
        <circle cx="9" cy="12" r="8" stroke="var(--text)" />
        <circle cx="15" cy="12" r="8" stroke="var(--accent)" />
      </svg>
      <span>Multi<span className="text-accent-strong">Verse</span></span>
    </span>
  );
}

const paths = {
  plus: "M12 5v14M5 12h14",
  copy: "M9 9h11v12H9zM15 6V3H4v12h2",
  edit: "m4 16 12-12 4 4-12 12H4zM13 7l4 4",
  leave: "M10 4H4v16h6M9 12h12m-5-5 5 5-5 5",
  people: "M15 20v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 4a3.5 3.5 0 0 1 0 6.5M18 14q4 1 4 6",
  play: "M6 4v16l14-8Z",
  upload: "M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5",
  down: "m6 9 6 6 6-6",
};

export function Icon({ name }: { name: keyof typeof paths }): ReactElement {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
