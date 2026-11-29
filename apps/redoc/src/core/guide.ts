// Short system-prompt guide for agents. Under 400 tokens: guide.test.ts estimates them.

export const AGENT_GUIDE = `Ops: a JSON array, run in order as one atomic batch.
A document is a title plus a flat list of blocks with stable ids.
read() gives Markdown with ids as comments: "## Plan <!-- b4 -->"; outline() lists headings.
Never put id comments in Markdown you send.
Text is Markdown: **bold** *italic* ~~strike~~ \`code\` [link](url); headings #-###, lists (- , 1. , - [ ] ) indent 0-3, > quotes, fenced code, ---, GFM tables, ![alt](url "caption").
insert markdown|blocks after?|before?(id; else at end) | replace block markdown|blocks (first keeps id)
update block type? level? checked? language? markdown? (keeps text) | delete block|from,to | move block|from,to after|before
replaceText find replace block? all? matchCase? (find must match once unless all; plain text keeps marks)
mark block find? bold? italic? strike? code? link?(url|false)
setCell block row col markdown (1-based) | tableRows/tableCols block action(insert|delete) at count? | setTitle title
blocks: [{"id":"risks","type":"heading","level":2,"markdown":"Risks"}] (your ids: a-z 0-9 -)
Returns {ok:true,changed,inserted,deleted} (inserted ids in order) or {ok:false,errors}.
Example:
[{"op":"insert","markdown":"## Next steps\\n\\n- [ ] Send the deck"},{"op":"replaceText","find":"deck","replace":"board deck"}]`;
