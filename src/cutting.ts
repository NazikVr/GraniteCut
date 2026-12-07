import { groupForOffcut } from './grouped-cutting';

export interface Part {
  id: number;
  name?: string;
  width: number;
  height: number;
}

export interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Placement extends Rectangle {
  id: number;
  name?: string;
}

export interface Cut extends Rectangle {
  axis: 'horizontal' | 'vertical';
}

export interface CutRequest {
  width: number;
  height: number;
  kerf: number;
  parts: Part[];
  minimumOffcutWidth?: number;
}

export interface CutResult {
  placed: Placement[];
  remaining: Part[];
  offcuts: Rectangle[];
  cuts: Cut[];
}

export const unitsPerMillimeter = 10;

export function totalCutLength(cuts: Cut[]) {
  return cuts.reduce((sum, cut) =>
    sum + (cut.axis === 'vertical' ? cut.height : cut.width), 0);
}

interface Layout extends CutResult {
  preferredOffcut: Rectangle;
}

function area({ width, height }: Rectangle | Part) {
  return width * height;
}

export function compareOffcuts(a: Rectangle, b: Rectangle, minimumWidth = 0) {
  if (minimumWidth > 0) {
    const shorterA = Math.min(a.width, a.height);
    const shorterB = Math.min(b.width, b.height);
    const usefulA = shorterA >= minimumWidth;
    const usefulB = shorterB >= minimumWidth;
    if (usefulA !== usefulB) return Number(usefulB) - Number(usefulA);
    if (usefulA) return Math.max(b.width, b.height) - Math.max(a.width, a.height)
      || shorterB - shorterA;
  }
  return area(b) - area(a);
}

const emptyOffcut: Rectangle = { x: 0, y: 0, width: 0, height: 0 };

export function preferredOffcut(offcuts: Rectangle[], minimumWidth = 0) {
  return offcuts.reduce((best, offcut) =>
    compareOffcuts(offcut, best, minimumWidth) < 0 ? offcut : best, emptyOffcut);
}

function fits(size: number, space: number, kerf: number) {
  return size === space || kerf <= space - size;
}

function split(block: Rectangle, width: number, height: number, kerf: number, verticalFirst: boolean) {
  const cuts: Cut[] = [];
  const offcuts: Rectangle[] = [];
  const strip = { ...block };
  const cutWidth = () => {
    if (width === strip.width) return;
    const x = strip.x + width;
    cuts.push({ ...strip, x, width: kerf, axis: 'vertical' });
    const rest = strip.width - width - kerf;
    if (rest > 0) offcuts.push({ ...strip, x: x + kerf, width: rest });
    strip.width = width;
  };
  const cutHeight = () => {
    if (height === strip.height) return;
    const y = strip.y + height;
    cuts.push({ ...strip, y, height: kerf, axis: 'horizontal' });
    const rest = strip.height - height - kerf;
    if (rest > 0) offcuts.push({ ...strip, y: y + kerf, height: rest });
    strip.height = height;
  };
  if (verticalFirst) {
    cutWidth();
    cutHeight();
  } else {
    cutHeight();
    cutWidth();
  }
  return { cuts, offcuts };
}

function compareLayouts(a: Layout, b: Layout, minimumWidth: number) {
  return b.placed.length - a.placed.length
    || compareOffcuts(a.preferredOffcut, b.preferredOffcut, minimumWidth)
    || a.offcuts.length - b.offcuts.length
    || a.cuts.length - b.cuts.length;
}

function search(initial: Layout, parts: Part[], kerf: number, beamWidth: number, minimumWidth: number) {
  let layouts = [initial];

  for (const part of parts) {
    const candidates: Layout[] = [];
    for (const layout of layouts) {
      const orientations = part.width === part.height
        ? [part]
        : [part, { ...part, width: part.height, height: part.width }];
      for (const [index, block] of layout.offcuts.entries()) {
        for (const oriented of orientations) {
          if (!fits(oriented.width, block.width, kerf)
            || !fits(oriented.height, block.height, kerf)) continue;
          const splitOrders = oriented.width === block.width || oriented.height === block.height
            ? [false] : [false, true];
          for (const verticalFirst of splitOrders) {
            const splitBlock = split(block, oriented.width, oriented.height, kerf, verticalFirst);
            const offcuts = [...layout.offcuts];
            offcuts.splice(index, 1, ...splitBlock.offcuts);
            candidates.push({
              placed: [...layout.placed, { ...oriented, x: block.x, y: block.y }],
              remaining: layout.remaining,
              offcuts,
              cuts: [...layout.cuts, ...splitBlock.cuts],
              preferredOffcut: preferredOffcut(offcuts, minimumWidth),
            });
          }
        }
      }
      candidates.push({ ...layout, remaining: [...layout.remaining, part] });
    }
    const seen = new Set<string>();
    layouts = [];
    for (const candidate of candidates.sort((a, b) => compareLayouts(a, b, minimumWidth))) {
      // Future pieces depend on the available block sizes, not their locations.
      const key = candidate.placed.length + '|' + candidate.offcuts
        .map(({ width, height }) => `${width}x${height}`).sort().join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      layouts.push(candidate);
      if (layouts.length === beamWidth) break;
    }
  }
  return layouts[0];
}

function toMillimeters<T extends Rectangle>(rectangle: T): T {
  const { x, y, width, height } = rectangle;
  return {
    ...rectangle,
    x: x / unitsPerMillimeter,
    y: y / unitsPerMillimeter,
    width: width / unitsPerMillimeter,
    height: height / unitsPerMillimeter,
  };
}

export function cutSlab({ width, height, kerf, parts, minimumOffcutWidth = 0 }: CutRequest): CutResult {
  const slab = { x: 0, y: 0, width: width * unitsPerMillimeter, height: height * unitsPerMillimeter };
  const initial: Layout = {
    placed: [], remaining: [], offcuts: [slab], cuts: [], preferredOffcut: slab,
  };
  const scaled = parts.map((part) => ({
    ...part, width: part.width * unitsPerMillimeter, height: part.height * unitsPerMillimeter,
  }));
  const orderings = [
    [...scaled].sort((a, b) => area(b) - area(a)),
    [...scaled].sort((a, b) => Math.max(b.width, b.height) - Math.max(a.width, a.height)),
    [...scaled].sort((a, b) => Math.min(b.width, b.height) - Math.min(a.width, a.height)),
  ];
  if (scaled.length > 2 && scaled.length <= 16) {
    let seed = 148921;
    for (let attempt = 0; attempt < 96; attempt += 1) {
      const order = [...scaled];
      for (let index = order.length - 1; index > 0; index -= 1) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const swap = Math.floor(seed / 4294967296 * (index + 1));
        [order[index], order[swap]] = [order[swap], order[index]];
      }
      orderings.push(order);
    }
  }
  const kerfUnits = Math.round(kerf * unitsPerMillimeter);
  const beamWidth = parts.length <= 30 ? 256 : 20;
  function optimize(minimumWidth: number, baseline?: Layout) {
    const candidates = orderings.map((ordered) =>
      search(initial, ordered, kerfUnits, beamWidth, minimumWidth));
    if (baseline) {
      // Keep any better part count already found by the area-based search.
      candidates.push({ ...baseline, preferredOffcut: preferredOffcut(baseline.offcuts, minimumWidth) });
    }
    const compare = (a: Layout, b: Layout) => compareLayouts(a, b, minimumWidth);
    const best = candidates.sort(compare)[0];
    if (scaled.length < 3 || scaled.length > 12) return best;

    const grouped = groupForOffcut(scaled, slab, kerfUnits, {
      minimumWidth,
      minimumArea: best.placed.length !== scaled.length ? 0
        : minimumWidth === 0 ? area(best.preferredOffcut)
        : Math.min(best.preferredOffcut.width, best.preferredOffcut.height) >= minimumWidth
          ? Math.max(best.preferredOffcut.width, best.preferredOffcut.height) * minimumWidth : 0,
      minimumOffcut: best.placed.length === scaled.length ? best.preferredOffcut : emptyOffcut,
      compare: (a, b) => compareOffcuts(a, b, minimumWidth),
    });
    if (!grouped) return best;
    const candidate = {
      ...grouped, remaining: [], preferredOffcut: preferredOffcut(grouped.offcuts, minimumWidth),
    };
    return compare(candidate, best) < 0 ? candidate : best;
  }

  const baseline = optimize(0);
  const minimumWidth = Math.round(minimumOffcutWidth * unitsPerMillimeter);
  const best = minimumWidth > 0 ? optimize(minimumWidth, baseline) : baseline;

  return {
    placed: best.placed.map(toMillimeters),
    remaining: parts.filter((part) => best.remaining.some(({ id }) => id === part.id)),
    offcuts: best.offcuts.map(toMillimeters),
    cuts: best.cuts.map(toMillimeters),
  };
}
