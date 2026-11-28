// The formula engine: registers formula cells in the dependency graph,
// recalculates dirty cells in topological order (iterative Tarjan SCC) and
// writes results into cell.value. Cycles get #CYCLE!.

import type { Cow } from "../core/history.ts";
import {
  type Cell,
  type Computed,
  getCell,
  isError,
  isFormula,
  putCell,
  type Sheet,
  type WorkbookState,
} from "../core/model.ts";
import { deref, err, evaluate, isRef, sheetByName, type V } from "./evaluator.ts";
import { cellId, createGraph, type Prec, type Vertex } from "./graph.ts";
import { type Node, parseFormula } from "./parser.ts";
import type { CellKey, CreateEngine, Draft } from "./types.ts";

interface FNode {
  key: CellKey;
  ast: Node;
  precs: Prec[];
}

/** Visits every node (iteratively: operator chains make deep left spines). */
function walk(root: Node, cb: (n: Node) => void): void {
  const todo = [root];
  while (todo.length) {
    const n = todo.pop()!;
    cb(n);
    if (n.k === "u") todo.push(n.a);
    else if (n.k === "o") todo.push(n.a, n.b);
    else if (n.k === "f") todo.push(...n.args);
  }
}

const sameValue = (a: Computed | undefined, b: Computed): boolean =>
  a === b || (isError(a) && isError(b) && a.error === b.error && a.message === b.message);

const failure = (e: unknown) => err("#VALUE!", e instanceof Error ? e.message : String(e));

/**
 * Strongly connected components of the graph restricted to `succ`'s keys,
 * iteratively (no recursion). Components come out in reverse topological order.
 */
export function tarjan<K>(succ: Map<K, K[]>): K[][] {
  const it = tarjanSteps(succ);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** Steps between yields in the engine's generators. */
const STEP = 2048;

/** tarjan, yielding every STEP vertices. */
function* tarjanSteps<K>(succ: Map<K, K[]>): Generator<void, K[][], void> {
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
  let n = 0;
  for (const root of succ.keys()) {
    if (index.has(root)) continue;
    if (++n % STEP === 0) yield;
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

/** Runs a generator to completion and returns its result. */
function drain<T>(it: Generator<void, T, void>): T {
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

export const createEngine: CreateEngine = (live, options = {}) => {
  const now = options.now ?? (() => new Date());
  /** The state being calculated: the live one, or a draft during updateSteps(…, draft). */
  let state: WorkbookState = live;
  /** Copy-on-write for a draft: cells shared with the live state are copied before writing. */
  let cow: Cow | undefined;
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
      if ("value" in cell) setValue(sheet, row, col, cell, undefined);
      return;
    }
    let ast: Node;
    const precs: Prec[] = [];
    try {
      ast = parseFormula(cell.input as string);
      walk(ast, (n) => {
        if (n.k === "r") {
          const sh = n.sheet === undefined ? sheet : sheetByName(state, n.sheet);
          if (sh) precs.push([sh.id, n.r1, n.c1, n.r2, n.c2]);
        } else if (n.k === "f" && n.fn.volatile) volatile.add(id);
      });
    } catch (e) {
      // Defence in depth: the parser enforces limits, so this is not expected.
      ast = { k: "e", v: failure(e) };
      precs.length = 0;
      volatile.delete(id);
    }
    nodes.set(id, { key: { sheetId: sheet.id, row, col }, ast, precs });
    for (const p of precs) graph.add(id, p);
  }

  function compute(ast: Node, host: Sheet): Computed {
    stats.evaluations++;
    let v: V;
    try {
      v = evaluate(ast, { state, host, now });
    } catch (e) {
      // Not expected (the parser bounds nesting); keep the engine consistent anyway.
      return failure(e);
    }
    const s = isRef(v) ? deref(v) : v;
    return s === null ? 0 : s;
  }

  /** Writes a cached value (undefined deletes it), copying the cell first in a draft. */
  function setValue(sheet: Sheet, row: number, col: number, cell: Cell, v: Computed | undefined) {
    if (cow && !cow.owned.has(cell)) {
      cell = { ...cell };
      cow.owned.add(cell);
      putCell(sheet, row, col, cell, cow);
    }
    if (v === undefined) delete cell.value;
    else cell.value = v;
  }

  function* recalc(
    seeds: Iterable<Vertex>,
    sheets: Map<string, Sheet>,
  ): Generator<void, CellKey[], void> {
    // Transitive dependents of the seeds (formula ids and range nodes), with successor lists.
    const succ = new Map<Vertex, Vertex[]>();
    const todo = [...seeds];
    let visits = 0;
    while (todo.length) {
      if (++visits % STEP === 0) yield;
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
    const comps = yield* tarjanSteps(succ);
    let evals = 0;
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
        const v = cyclic ? err("#CYCLE!", "circular reference") : compute(n.ast, sheet);
        if (++evals % 256 === 0) yield;
        if (sameValue(cell.value, v)) continue;
        setValue(sheet, n.key.row, n.key.col, cell, v);
        done.push(n.key);
      }
    }
    return done;
  }

  function* rebuildSteps(): Generator<void, CellKey[], void> {
    graph.clear();
    nodes.clear();
    volatile.clear();
    let n = 0;
    for (const sheet of state.sheets)
      for (const [row, cols] of sheet.rows)
        for (const col of cols.keys()) {
          register(sheet, row, col);
          if (++n % STEP === 0) yield;
        }
    return yield* recalc(nodes.keys(), sheetMap());
  }

  function* updateSteps(changed: CellKey[]): Generator<void, CellKey[], void> {
    const sheets = sheetMap();
    const seeds: Vertex[] = [];
    for (let i = 0; i < changed.length; i++) {
      const k = changed[i]!;
      const id = cellId(k.sheetId, k.row, k.col);
      const sheet = sheets.get(k.sheetId);
      if (sheet) register(sheet, k.row, k.col);
      else unregister(id);
      seeds.push(id);
      graph.dependents(k.sheetId, k.row, k.col, (f) => seeds.push(f));
      if ((i + 1) % STEP === 0) yield;
    }
    seeds.push(...volatile);
    return yield* recalc(seeds, sheets);
  }

  /** Runs `steps` against `draft` (if given), restoring the live state afterwards. */
  function* within<T>(
    draft: Draft | undefined,
    steps: () => Generator<void, T, void>,
  ): Generator<void, T, void> {
    if (!draft) return yield* steps();
    const it = steps();
    try {
      for (;;) {
        state = draft.state;
        cow = draft.cow;
        const r = it.next();
        state = live;
        cow = undefined;
        if (r.done) return r.value;
        yield;
      }
    } finally {
      state = live;
      cow = undefined;
    }
  }

  return {
    stats,
    rebuild: () => drain(rebuildSteps()),
    update: (changed) => drain(updateSteps(changed)),
    rebuildSteps: (draft) => within(draft, rebuildSteps),
    updateSteps: (changed, draft) => within(draft, () => updateSteps(changed)),
  };
};
