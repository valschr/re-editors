// Short system-prompt guide for agents. Under 400 tokens: guide.test.ts estimates them.

export const AGENT_GUIDE = `Ops: JSON array, one atomic batch (all or nothing, one undo step).
Slides: 1920x1080 px canvas; refer to one by id (prefer ids) or 1-based position.
Layouts: title, title-body, two-column, section, image-text, quote, blank. Placeholders use their role as element id: title subtitle body left right image.
Text is Markdown, a paragraph per line: **bold** *italic* [link](url); "- " bullet, "1. " number, 2 spaces indent a level.
addSlide layout id? index? content{role:text} | deleteSlide | moveSlide index | duplicateSlide | setLayout layout | hideSlide hidden
setText element text | setNotes text | setBackground color | setTheme theme(light|dark|slate|warm) | setTitle title
addElement type(text|image|shape|table) id? x y w h + text, src, shape(rect|rounded|ellipse|line) fill, cells
updateElement element x y w h style fill src cells z(front|back) | deleteElement element
style: size(xs sm md lg xl 2xl title) align valign color; colors: text muted accent background surface #rrggbb.
read() lists slides; read(slide) gives elements. Result has warnings: fix them.
Example:
[{"op":"addSlide","id":"plan","layout":"title-body","content":{"title":"Plan","body":"- Hire **two**\\n  - Q1"}},{"op":"addElement","slide":"plan","type":"shape","shape":"rect","x":120,"y":230,"w":200,"h":8,"fill":"accent"}]`;
