// Models often answer with LaTeX such as $O(n \log n)$. The panels render plain Markdown, so the
// math is converted to readable Unicode text ("O(n log n)") where model output enters the app.
// Code (fenced or inline) is never touched, and unknown commands degrade to their plain name.

const SPACED: Record<string, string> = {
  cdot: "·",
  times: "×",
  div: "÷",
  pm: "±",
  mp: "∓",
  leq: "≤",
  le: "≤",
  geq: "≥",
  ge: "≥",
  neq: "≠",
  ne: "≠",
  approx: "≈",
  equiv: "≡",
  sim: "∼",
  propto: "∝",
  ll: "≪",
  gg: "≫",
  to: "→",
  rightarrow: "→",
  leftarrow: "←",
  leftrightarrow: "↔",
  Rightarrow: "⇒",
  Leftarrow: "⇐",
  Leftrightarrow: "⇔",
  implies: "⇒",
  iff: "⇔",
  in: "∈",
  notin: "∉",
  subset: "⊂",
  subseteq: "⊆",
  cup: "∪",
  cap: "∩",
  land: "∧",
  lor: "∨",
  mod: "mod",
  bmod: "mod",
};
const WORDS = new Set([
  "log", "ln", "lg", "exp", "sin", "cos", "tan", "min", "max", "gcd", "lim", "sup", "inf",
  "det", "arg", "deg",
]);
const SYMBOLS: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", theta: "θ",
  lambda: "λ", mu: "μ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", varphi: "φ",
  omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Pi: "Π", Sigma: "Σ",
  Phi: "Φ", Omega: "Ω",
  infty: "∞", sum: "∑", prod: "∏", int: "∫", partial: "∂", nabla: "∇", forall: "∀",
  exists: "∃", emptyset: "∅", neg: "¬", ast: "∗", star: "⋆", circ: "∘", bullet: "•",
  ldots: "…", dots: "…", cdots: "…", vdots: "⋮",
  lceil: "⌈", rceil: "⌉", lfloor: "⌊", rfloor: "⌋", langle: "⟨", rangle: "⟩",
  mid: "|", vert: "|", Vert: "‖", "|": "‖",
  quad: " ", qquad: " ", ",": " ", ";": " ", ":": " ", ">": " ", "!": "", " ": " ",
  "\\": " ", "{": "{", "}": "}", "%": "%", $: "$", "&": "&", "#": "#", _: "_",
};
const DROPPED = new Set(["left", "right", "big", "Big", "bigg", "Bigg", "displaystyle", "limits"]);
const TEXT_LIKE = new Set([
  "text", "textbf", "textit", "mathrm", "mathbf", "mathit", "mathcal", "mathbb", "operatorname",
  "boldsymbol", "mbox",
]);

const SUPERSCRIPT: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸",
  "9": "⁹", "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", n: "ⁿ", i: "ⁱ", k: "ᵏ", m: "ᵐ",
  x: "ˣ", y: "ʸ", a: "ᵃ", b: "ᵇ", c: "ᶜ", d: "ᵈ", e: "ᵉ", t: "ᵗ", p: "ᵖ", r: "ʳ", s: "ˢ",
};
const SUBSCRIPT: Record<string, string> = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈",
  "9": "₉", "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎", a: "ₐ", e: "ₑ", i: "ᵢ", j: "ⱼ",
  k: "ₖ", m: "ₘ", n: "ₙ", o: "ₒ", p: "ₚ", r: "ᵣ", s: "ₛ", t: "ₜ", u: "ᵤ", v: "ᵥ", x: "ₓ",
};

// One argument: a {braced group}, a \command, or a single character.
function argument(tex: string, at: number): [string, number] {
  while (tex[at] === " ") at++;
  if (at >= tex.length) return ["", at];
  if (tex[at] === "{") {
    let depth = 0;
    for (let i = at; i < tex.length; i++) {
      if (tex[i] === "\\") i++;
      else if (tex[i] === "{") depth++;
      else if (tex[i] === "}" && --depth === 0) return [tex.slice(at + 1, i), i + 1];
    }
    return [tex.slice(at + 1), tex.length];
  }
  if (tex[at] === "\\") {
    const command = /^\\(?:[A-Za-z]+|.)/.exec(tex.slice(at))![0];
    return [command, at + command.length];
  }
  return [tex[at], at + 1];
}
// Only a number or one character reads unambiguously without parentheses ("2k" would not).
const isSimple = (value: string) => /^\d+(?:\.\d+)?$/.test(value) || [...value].length === 1;
const wrap = (value: string) => (isSimple(value) ? value : `(${value})`);

function convert(tex: string): string {
  let out = "";
  for (let i = 0; i < tex.length; ) {
    const char = tex[i];
    if (char === "\\") {
      const name = /^\\([A-Za-z]+|.)/.exec(tex.slice(i))![1];
      i += name.length + 1;
      if (name === "frac" || name === "dfrac" || name === "tfrac") {
        const [top, afterTop] = argument(tex, i);
        const [bottom, afterBottom] = argument(tex, afterTop);
        i = afterBottom;
        out += `${wrap(convert(top))}/${wrap(convert(bottom))}`;
      } else if (name === "sqrt") {
        if (tex[i] === "[") i = (tex.indexOf("]", i) + 1 || i + 1); // root index is dropped
        const [inner, after] = argument(tex, i);
        i = after;
        out += "√" + wrap(convert(inner));
      } else if (TEXT_LIKE.has(name)) {
        const [inner, after] = argument(tex, i);
        i = after;
        out += convert(inner);
      } else if (DROPPED.has(name)) {
        if (tex[i] === ".") i++; // \right. has no visible delimiter
      } else if (name in SPACED) out += ` ${SPACED[name]} `;
      else if (WORDS.has(name)) out += (/[A-Za-z0-9)]$/.test(out) ? " " : "") + name;
      else out += SYMBOLS[name] ?? name;
    } else if (char === "^" || char === "_") {
      const [group, after] = argument(tex, i + 1);
      i = after;
      const value = convert(group);
      const table = char === "^" ? SUPERSCRIPT : SUBSCRIPT;
      out += [...value].every((c) => table[c])
        ? [...value].map((c) => table[c]).join("")
        : char + wrap(value);
    } else if (char === "{" || char === "}") i++;
    else if (char === "~") {
      out += " ";
      i++;
    } else {
      out += char;
      i++;
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

// $..$ counts as math only when it clearly is (so "$5 and $10" is left alone).
const MATH =
  /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\\$\w])\$(?![\s$])([^$\n]+?)(?<![\s\\$])\$(?![\d$])|(?<![\\$\w])\$[ \t]+([^$\n]+?)[ \t]+\$(?![\d$])/g;
const LOOKS_LIKE_MATH = /[\\^_{}=<>]|[A-Za-z]/;
// Spaced "$ x $" is common in model output but also what currency looks like, so it needs more.
const STRONG_MATH = /[\\^_{}=<>]/;
// Fenced code (including one still streaming in) and inline code are never converted.
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/;

export function mathToText(text: string): string {
  if (!text.includes("$") && !text.includes("\\")) return text;
  return text
    .split(CODE)
    .map((part, index) =>
      index % 2
        ? part
        : part.replace(MATH, (match, display, bracket, paren, inline, spaced) => {
            const tex = display ?? bracket ?? paren ?? inline ?? spaced;
            if (inline !== undefined && !LOOKS_LIKE_MATH.test(tex)) return match;
            if (spaced !== undefined && !STRONG_MATH.test(tex)) return match;
            return convert(tex);
          }),
    )
    .join("");
}
