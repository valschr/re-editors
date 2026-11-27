// The formula engine: registers formula cells in the dependency graph,
// recalculates dirty cells in topological order (iterative Tarjan SCC) and
// writes results into cell.value. Cycles get #CYCLE!.

import { type Computed, getCell, isFormula, type Sheet } from "../core/model.ts";
import { deref, err, evaluate, isRef, sheetByName, type V } from "./evaluator.ts";
import { cellId, createGraph, type Prec, type Vertex } from "./graph.ts";
import { type Node, parseFormula } from "./parser.ts";
import type { CellKey, CreateEngine } from "./types.ts";

interface FNode {
  key: CellKey;
  ast: Node;
  precs: Prec[];
}

function walk(n: Node, cb: (n: Node) => void): void {
  cb(n);
  if (n.k === "u") walk(n.a, cb);
  else if (n.k === "o") {
    walk(n.a, cb);
    walk(n.b, cb);
  } else if (n.k === "f") for (const a of n.args) walk(a, cb);
}

/**
 * Strongly connected components of the graph restricted to `succ`'s keys,
 * iteratively (no recursion). Components come out in reverse topological order.
 */
export function tarjan<K>(succ: Map<K, K[]>): K[][] {
  const index = new Map<K, number>();
  const low = new Map<K, number>();
  const onStack = new Set<K>();
  const stack: K[] = [];
  const comps: K[][] = [];
  let next = 0;
  const visit = (v: K) => {
    index.set(v, next);
    low.set(v, next++);
    stack.push(v);
    onStack.add(v);
  };
  for (const root of succ.keys()) {
    if (index.has(root)) continue;
    visit(root);
    const work: [K, number][] = [[root, 0]];
    while (work.length) {
      const top = work[work.length - 1]!;
      const u = top[0];
      const out = succ.get(u)!;
      if (top[1] < out.length) {
        const w = out[top[1]++]!;
        if (!index.has(w)) {
          visit(w);
          work.push([w, 0]);
        } else if (onStack.has(w)) low.set(u, Math.min(low.get(u)!, index.get(w)!));
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent[0], Math.min(low.get(parent[0])!, low.get(u)!));
      if (low.get(u) === index.get(u)) {
        const comp: K[] = [];
        let w: K;
        do {
          w = stack.pop()!;
          onStack.delete(w);
          comp.push(w);
        } while (w !== u);
        comps.push(comp);
      }
    }
  }
  return comps;
}

export const createEngine: CreateEngine = (state, options = {}) => {
  const now = options.now ?? (() => new Date());
  const graph = createGraph();
  const nodes = new Map<string, FNode>();
  const volatile = new Set<string>();
  const stats = { evaluations: 0 };

  const sheetMap = () => new Map(state.sheets.map((s) => [s.id, s]));

  function unregister(id: string): void {
    const n = nodes.get(id);
    if (!n) return;
    for (const p of n.precs) graph.remove(id, p);
    nodes.delete(id);
    volatile.delete(id);
  }

  function register(sheet: Sheet, row: number, col: number): void {
    const id = cellId(sheet.id, row, col);
    unregister(id);
    const cell = getCell(sheet, row, col);
    if (!cell) return;
    if (!isFormula(cell.input)) {
      if ("value" in cell) delete cell.value;
      return;
    }
    const ast = parseFormula(cell.input as string);
    const precs: Prec[] = [];
    walk(ast, (n) => {
      if (n.k === "r") {
        const sh = n.sheet === undefined ? sheet : sheetByName(state, n.sheet);
        if (sh) precs.push([sh.id, n.r1, n.c1, n.r2, n.c2]);
      } else if (n.k === "f" && n.fn.volatile) volatile.add(id);
    });
    nodes.set(id, { key: { sheetId: sheet.id, row, col }, ast, precs });
    for (const p of precs) graph.add(id, p);
  }

  function compute(ast: Node, host: Sheet): Computed {
    stats.evaluations++;
    let v: V;
    try {
      v = evaluate(ast, { state, host, now });
    } catch (e) {
      // Only reachable on pathological input (e.g. nesting deep enough to overflow the stack).
      return err("#VALUE!", e instanceof Error ? e.message : String(e));
    }
    const s = isRef(v) ? deref(v) : v;
    return s === null ? 0 : s;
  }

  function recalc(seeds: Iterable<Vertex>, sheets: Map<string, Sheet>): CellKey[] {
    // Transitive dependents of the seeds (formula ids and range nodes), with successor lists.
    const succ = new Map<Vertex, Vertex[]>();
    const todo = [...seeds];
    while (todo.length) {
      const v = todo.pop()!;
      if (succ.has(v)) continue;
      const out: Vertex[] = [];
      const add = (w: Vertex) => void out.push(w);
      if (typeof v !== "string") graph.rangeDependents(v, add);
      else {
        const n = nodes.get(v);
        if (!n) continue;
        graph.dependents(n.key.sheetId, n.key.row, n.key.col, add);
      }
      succ.set(v, out);
      for (const w of out) if (!succ.has(w)) todo.push(w);
    }
    const comps = tarjan(succ);
    const done: CellKey[] = [];
    for (let k = comps.length - 1; k >= 0; k--) {
      const comp = comps[k]!;
      const cyclic = comp.length > 1 || succ.get(comp[0]!)!.includes(comp[0]!);
      for (const id of comp) {
        if (typeof id !== "string") continue;
        const n = nodes.get(id)!;
        const sheet = sheets.get(n.key.sheetId);
        const cell = sheet && getCell(sheet, n.key.row, n.key.col);
        if (!cell) continue;
        cell.value = cyclic ? err("#CYCLE!", "circular reference") : compute(n.ast, sheet);
        done.push(n.key);
      }
    }
    return done;
  }

  return {
    stats,
    rebuild() {
      graph.clear();
      nodes.clear();
      volatile.clear();
      for (const sheet of state.sheets)
        for (const [row, cols] of sheet.rows)
          for (const col of cols.keys()) register(sheet, row, col);
      return recalc(nodes.keys(), sheetMap());
    },
    update(changed) {
      const sheets = sheetMap();
      const seeds: Vertex[] = [];
      for (const k of changed) {
        const id = cellId(k.sheetId, k.row, k.col);
        const sheet = sheets.get(k.sheetId);
        if (sheet) register(sheet, k.row, k.col);
        else unregister(id);
        seeds.push(id);
        graph.dependents(k.sheetId, k.row, k.col, (f) => seeds.push(f));
      }
      seeds.push(...volatile);
      return recalc(seeds, sheets);
    },
  };
};
