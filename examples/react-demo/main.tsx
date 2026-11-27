/** @jsxImportSource react */
// React app using `@valschr/resheet/react` (imported from source here; in an app:
// `import { Spreadsheet, createWorkbook } from "@valschr/resheet/react"` and
// `import "@valschr/resheet/styles.css"`). The pragma above selects React's JSX runtime
// for this file; the rest of the repository compiles JSX for Preact.
import { StrictMode, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { createWorkbook, Spreadsheet, type SpreadsheetHandle } from "../../src/react/index.tsx";
import "../../src/ui/styles.css";
import "../../src/ui/chrome.css";

function App() {
  const workbook = useMemo(() => {
    const wb = createWorkbook();
    wb.apply([
      { op: "renameTab", tab: "Sheet1", name: "Budget" },
      {
        op: "set",
        range: "A1",
        values: [
          ["Item", "Cost", "Status"],
          ["Rent", 1200, { tags: ["paid"] }],
          ["Food", 450, { tags: ["open", "urgent"] }],
          ["Total", "=SUM(B2:B3)", null],
        ],
      },
      { op: "format", range: "A1:C1", bold: true },
    ]);
    return wb;
  }, []);
  const sheet = useRef<SpreadsheetHandle>(null);
  const [readOnly, setReadOnly] = useState(false);
  const [changes, setChanges] = useState(0);
  const [total, setTotal] = useState<unknown>(null);

  const addRow = () => {
    // Insert inside B2:B3 so SUM(B2:B3) grows to include the new row.
    sheet.current?.apply([
      { op: "insertRows", at: 3 },
      { op: "set", range: "A3:C3", values: [["Snacks", 30, { tags: ["open"] }]] },
    ]);
    const rows = workbook.read("A:A").values.filter((r) => r[0] !== null).length;
    setTotal(sheet.current?.read(`B${rows}`).values[0]?.[0]);
  };

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button onClick={addRow}>Add a row via ref</button>
        <label>
          <input
            type="checkbox"
            checked={readOnly}
            onChange={(e) => setReadOnly(e.currentTarget.checked)}
          />{" "}
          read-only
        </label>
        <span>
          changes: {changes} {total !== null && `· total ${JSON.stringify(total)}`}
        </span>
      </div>
      <Spreadsheet
        ref={sheet}
        workbook={workbook}
        height={400}
        readOnly={readOnly}
        className="my-sheet"
        onChange={() => setChanges((n) => n + 1)}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
