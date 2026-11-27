// Dependency index: which formulas read a given cell.
//
// Single-cell precedents are direct edges cell -> formula. Range precedents are
// shared range nodes (one per distinct range, however many formulas read it),
// so SUM(A1:A50000) is one node, not 50,000 edges. Range nodes are vertices of
// the recalculation graph: cell -> range -> formulas.
//
// Ranges with the same sheet, first row and columns (running totals like
// SUM($B$1:B9)) form a group sorted by last row. Each range in a group contains
// the previous one, so a cell links only to the smallest range of the group
// containing it, and each range links to the next larger one. That keeps the
// graph linear for running totals instead of quadratic.
//
// Groups are indexed by (column, block of BLOCK rows) so a cell only checks the
// groups near it. Groups wider than WIDE columns use the column key "*", and
// groups taller than TALL blocks use the block key "T".

/** A precedent: sheet id plus inclusive 0-based bounds. */
export type Prec = [sheetId: string, r1: number, c1: number, r2: number, c2: number];

export interface RangeNode {
  p: Prec;
  /** Formula ids reading this range. */
  deps: Set<string>;
  g: Group;
}

interface Group {
  key: string;
  sheetId: string;
  r1: number;
  c1: number;
  c2: number;
  /** Largest last row ever added (the indexed extent; not shrunk on removal). */
  hi: number;
  /** Sorted by last row (p[3]) when `sorted`. */
  nodes: RangeNode[];
  sorted: boolean;
}

/** A vertex of the recalculation graph: a formula cell id or a range node. */
export type Vertex = string | RangeNode;

const WIDE = 32;
const BLOCK_BITS = 6; // 64 rows
const TALL = 32; // blocks

export const cellId = (sheetId: string, row: number, col: number): string =>
  `${sheetId}\t${row}\t${col}`;

function nodes(g: Group): RangeNode[] {
  if (!g.sorted) {
    g.nodes.sort((a, b) => a.p[3] - b.p[3]);
    g.sorted = true;
  }
  return g.nodes;
}

/** Index of the first node of g whose last row is >= row, or -1. */
function firstFrom(g: Group, row: number): number {
  const ns = nodes(g);
  let lo = 0;
  let hi = ns.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ns[mid]!.p[3] < row) lo = mid + 1;
    else hi = mid;
  }
  return lo < ns.length ? lo : -1;
}

export function createGraph() {
  const cells = new Map<string, Set<string>>();
  const ranges = new Map<string, RangeNode>();
  const groups = new Map<string, Group>();
  const index = new Map<string, Set<Group>>();

  /** Calls cb with every index key of a group. */
  const keysOf = (g: Group, cb: (k: string) => void) => {
    const b1 = g.r1 >> BLOCK_BITS;
    const b2 = g.hi >> BLOCK_BITS;
    const blocks = b2 - b1 >= TALL ? ["T"] : Array.from({ length: b2 - b1 + 1 }, (_, i) => b1 + i);
    const wide = g.c2 - g.c1 >= WIDE;
    for (let c = wide ? -1 : g.c1; c <= (wide ? -1 : g.c2); c++)
      for (const b of blocks) cb(`${g.sheetId}\t${wide ? "*" : c}\t${b}`);
  };
  const place = (g: Group) =>
    keysOf(g, (k) => {
      let set = index.get(k);
      if (!set) index.set(k, (set = new Set()));
      set.add(g);
    });
  const unplace = (g: Group) =>
    keysOf(g, (k) => {
      const set = index.get(k);
      if (set?.delete(g) && set.size === 0) index.delete(k);
    });

  return {
    add(fid: string, p: Prec): void {
      const [s, r1, c1, r2, c2] = p;
      if (r1 === r2 && c1 === c2) {
        const id = cellId(s, r1, c1);
        let set = cells.get(id);
        if (!set) cells.set(id, (set = new Set()));
        set.add(fid);
        return;
      }
      const key = p.join("\t");
      let n = ranges.get(key);
      if (!n) {
        const gk = `${s}\t${r1}\t${c1}\t${c2}`;
        let g = groups.get(gk);
        if (!g) {
          g = { key: gk, sheetId: s, r1, c1, c2, hi: r2, nodes: [], sorted: true };
          groups.set(gk, g);
          place(g);
        } else if (r2 > g.hi) {
          unplace(g);
          g.hi = r2;
          place(g);
        }
        n = { p, deps: new Set(), g };
        ranges.set(key, n);
        g.nodes.push(n);
        g.sorted = false;
      }
      n.deps.add(fid);
    },

    remove(fid: string, p: Prec): void {
      const [s, r1, c1, r2, c2] = p;
      if (r1 === r2 && c1 === c2) {
        const id = cellId(s, r1, c1);
        const set = cells.get(id);
        if (set?.delete(fid) && set.size === 0) cells.delete(id);
        return;
      }
      const key = p.join("\t");
      const n = ranges.get(key);
      if (!n || !n.deps.delete(fid) || n.deps.size > 0) return;
      ranges.delete(key);
      const g = n.g;
      g.nodes.splice(g.nodes.indexOf(n), 1);
      if (g.nodes.length) return;
      groups.delete(g.key);
      unplace(g);
    },

    /** Successors of a cell: formulas reading it directly and the range nodes it enters. */
    dependents(sheetId: string, row: number, col: number, cb: (v: Vertex) => void): void {
      cells.get(cellId(sheetId, row, col))?.forEach((f) => cb(f));
      const hit = (g: Group) => {
        if (row < g.r1 || col < g.c1 || col > g.c2) return;
        const i = firstFrom(g, row);
        if (i >= 0) cb(g.nodes[i]!);
      };
      const b = row >> BLOCK_BITS;
      for (const k of [`${col}\t${b}`, `${col}\tT`, `*\t${b}`, "*\tT"])
        index.get(`${sheetId}\t${k}`)?.forEach(hit);
    },

    /** Successors of a range node: its formulas and the next larger range of its group. */
    rangeDependents(n: RangeNode, cb: (v: Vertex) => void): void {
      n.deps.forEach((f) => cb(f));
      const ns = nodes(n.g);
      const i = firstFrom(n.g, n.p[3]);
      const next = ns[i + 1];
      if (next) cb(next);
    },

    clear(): void {
      cells.clear();
      ranges.clear();
      groups.clear();
      index.clear();
    },
  };
}
