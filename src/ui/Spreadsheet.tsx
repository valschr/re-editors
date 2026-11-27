export interface SpreadsheetProps {
  /** Grid height in pixels. */
  height?: number;
}

/** Spreadsheet component. Placeholder until milestone 5. Note: Preact 11 does not append "px" to numeric styles. */
export function Spreadsheet({ height = 480 }: SpreadsheetProps) {
  return (
    <div class="ss-root" role="grid" aria-label="Spreadsheet" style={{ height: `${height}px` }}>
      <div class="ss-empty">resheet</div>
    </div>
  );
}
