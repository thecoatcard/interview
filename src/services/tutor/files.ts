import {
  lstat,
  realpath,
  mkdir,
  writeFile,
  readFile,
  readdir,
} from "node:fs/promises";
import {
  resolve,
  relative,
  dirname,
  isAbsolute,
  sep,
  extname,
  join,
} from "node:path";

export class TutorFiles {
  folder = "";
  async select(folder: string) {
    this.folder = await realpath(folder);
  }
  private async target(name: string, create = false) {
    if (!this.folder) throw new Error("Choose a tutor working folder first.");
    if (
      !name ||
      name.length > 240 ||
      /[\x00-\x1f<>:"|?*]/.test(name) ||
      /^[\\/]|^[a-z]:/i.test(name)
    )
      throw new Error("Use a relative file path inside the working folder.");
    const pieces = name.replaceAll("\\", "/").split("/");
    if (
      pieces.some(
        (p) =>
          !p ||
          p === "." ||
          p === ".." ||
          /[. ]$/.test(p) ||
          /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(p),
      )
    )
      throw new Error("Invalid tutor file path.");
    if (
      ![
        ".md",
        ".txt",
        ".json",
        ".js",
        ".ts",
        ".tsx",
        ".py",
        ".java",
        ".cpp",
        ".html",
        ".css",
        ".sql",
        ".go",
        ".rs",
        ".yaml",
        ".yml",
      ].includes(extname(name).toLowerCase())
    )
      throw new Error("Choose a supported text, note or code file extension.");
    const root = await realpath(this.folder);
    if (root !== this.folder)
      throw new Error("Working folder changed. Choose it again.");
    const target = resolve(root, ...pieces),
      inside = relative(root, target);
    if (isAbsolute(inside) || inside === ".." || inside.startsWith(".." + sep))
      throw new Error("File must stay inside the chosen folder.");
    let current = root;
    for (const piece of pieces) {
      current = join(current, piece);
      try {
        if ((await lstat(current)).isSymbolicLink())
          throw new Error("Linked paths are not allowed in the tutor folder.");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    if (create) await mkdir(dirname(target), { recursive: true });
    return target;
  }
  async write(path: string, content: string) {
    if (Buffer.byteLength(content) > 100000)
      throw new Error("Tutor files must be under 100 KB.");
    const target = await this.target(path, true);
    try {
      await writeFile(target, content, { encoding: "utf8", flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST")
        throw new Error(
          "That file already exists. Choose a new filename; existing files are never overwritten.",
        );
      throw error;
    }
    return { path, saved: true, bytes: Buffer.byteLength(content) };
  }
  async read(path: string) {
    const target = await this.target(path);
    if ((await lstat(target)).size > 100000)
      throw new Error("Tutor files must be under 100 KB.");
    return { path, content: (await readFile(target, "utf8")).slice(0, 20000) };
  }
  async list() {
    if (!this.folder) throw new Error("Choose a tutor working folder first.");
    return {
      files: (await readdir(this.folder, { withFileTypes: true }))
        .filter((e) => !e.isSymbolicLink())
        .slice(0, 100)
        .map((e) => ({ name: e.name, directory: e.isDirectory() })),
    };
  }
}
