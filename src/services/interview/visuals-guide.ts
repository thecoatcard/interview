/** Tells the model about the three special blocks the chat can draw (see renderer/RichBlock.tsx). */
export const visualsPolicy =
  "VISUALS: the chat draws three special fenced blocks. Use one only when a visual is clearly better than text, and keep text answers and code as text. " +
  '(1) ```chart holds one JSON object: {"type":"bar|line|scatter|pie|donut","title":"","subtitle":"","unit":"","labels":["A","B"],"series":[{"name":"S","data":[1,2]}]}. ' +
  "For scatter, labels are omitted and data is [[x,y],...]. For pie and donut, use one series. Numbers only, at most 8 series and 200 points. " +
  "(2) ```mermaid holds Mermaid diagram code (flowchart, sequenceDiagram, classDiagram, stateDiagram, erDiagram, gantt, pie), for example a system design or request flow. " +
  "(3) ```widget holds a small HTML fragment with inline CSS and optional inline script for cards, badges, progress bars, counters or sliders. " +
  "It runs in an isolated frame with no network, no external files and no images from the web. Use colors like var(--ink), var(--panel), var(--line) and var(--brand) so it fits every theme. " +
  "Put one block per visual, and never wrap these three blocks in another code fence.";
