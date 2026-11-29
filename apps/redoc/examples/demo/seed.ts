import type { Op } from "../../src/index.ts";

/** The playground's starting document, built with the same ops an agent would send. */
export const SEED: Op[] = [
  { op: "setTitle", title: "Product launch brief" },
  {
    op: "insert",
    blocks: [
      {
        id: "intro",
        type: "paragraph",
        markdown:
          "This document is edited by people and by agents. Agents send JSON operations; you type, paste and drag. Press **/** for blocks, select text for the formatting bar, and use the agent console on the right.",
      },
      { id: "quote", type: "quote", markdown: "Ship the smallest thing that teaches us the most." },
      { id: "goals", type: "heading", level: 2, markdown: "Goals" },
      { id: "goals-list-1", type: "bullet", markdown: "Beta with **50 teams** by March" },
      { id: "goals-list-2", type: "bullet", markdown: "Weekly feedback calls" },
      {
        id: "goals-list-3",
        type: "bullet",
        level: 1,
        markdown: "Notes in the [shared folder](https://example.com)",
      },
    ],
  },
  {
    op: "insert",
    markdown: `## Timeline

1. Private beta
2. Public beta
   1. Pricing page
   2. Docs
3. Launch

## Checklist

- [x] Name approved
- [ ] Landing page copy
- [ ] Press kit; make sure partners recieve it a week early

## Budget

| Item | Q1 | Q2 |
|---|---|---|
| Ads | 12,000 | 18,000 |
| Events | 4,500 | 6,000 |

---

\`\`\`json
{ "op": "replaceText", "find": "recieve", "replace": "receive" }
\`\`\``,
  },
];
