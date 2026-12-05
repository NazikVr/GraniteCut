import type { Cut, Part, Placement, Rectangle } from './cutting';

interface Size {
  width: number;
  height: number;
}

type Group = Size & (
  { part: Part } | { first: Group; second: Group; vertical: boolean }
);

interface GroupedLayout {
  placed: Placement[];
  offcuts: Rectangle[];
  cuts: Cut[];
}

interface BlockSplit {
  first: Rectangle;
  second: Rectangle;
  cut: Cut;
}

function divide(block: Rectangle, length: number, vertical: boolean, kerf: number): BlockSplit {
  const axis = vertical ? 'x' : 'y';
  const size = vertical ? 'width' : 'height';
  const position = block[axis] + length;
  return {
    first: { ...block, [size]: length },
    second: { ...block, [axis]: position + kerf, [size]: block[size] - length - kerf },
    cut: { ...block, [axis]: position, [size]: kerf, axis: vertical ? 'vertical' : 'horizontal' },
  };
}

function pack(group: Group, block: Rectangle, kerf: number, layout: GroupedLayout): boolean {
  if ('part' in group) {
    let current = block;
    for (const vertical of [true, false]) {
      const dimension = vertical ? 'width' : 'height';
      const margin = current[dimension] - group[dimension];
      if (margin === 0) continue;
      if (margin < kerf) return false;
      const { first, second, cut } = divide(current, group[dimension], vertical, kerf);
      layout.cuts.push(cut);
      if (second[dimension] > 0) layout.offcuts.push(second);
      current = first;
    }
    layout.placed.push({ ...group.part, ...current });
    return true;
  }

  const { first, second, cut } = divide(
    block, group.vertical ? group.first.width : group.first.height, group.vertical, kerf,
  );
  layout.cuts.push(cut);
  return pack(group.first, first, kerf, layout) && pack(group.second, second, kerf, layout);
}

function countCuts(group: Group, width = group.width, height = group.height): number {
  if ('part' in group) return Number(width !== group.width) + Number(height !== group.height);
  if (group.vertical) {
    return 1 + countCuts(group.first, group.first.width, height)
      + countCuts(group.second, width - group.width + group.second.width, height);
  }
  return 1 + countCuts(group.first, width, group.first.height)
    + countCuts(group.second, width, height - group.height + group.second.height);
}

function envelopes(parts: Part[], slab: Rectangle, kerf: number) {
  const full = (1 << parts.length) - 1;
  const groups: Group[][] = [[]];
  const areas = [0];

  for (let mask = 1; mask <= full; mask += 1) {
    const byWidth = new Map<number, Group>();
    function add(group: Group) {
      const { width, height } = group;
      if (width > slab.width || height > slab.height) return;
      const existing = byWidth.get(width);
      if (!existing || height < existing.height
        || (height === existing.height && countCuts(group) < countCuts(existing))) {
        byWidth.set(width, group);
      }
    }

    const bit = mask & -mask;
    const part = parts[31 - Math.clz32(bit)];
    areas[mask] = areas[mask ^ bit] + part.width * part.height;

    if (mask === bit) {
      add({ width: part.width, height: part.height, part });
      add({ width: part.height, height: part.width, part });
    } else {
      for (let subset = (mask - 1) & mask; subset; subset = (subset - 1) & mask) {
        const rest = mask ^ subset;
        if (subset > rest) continue;
        for (const first of groups[subset]) {
          for (const second of groups[rest]) {
            add({
              first, second, vertical: true,
              width: first.width + second.width + kerf,
              height: Math.max(first.height, second.height),
            });
            add({
              first, second, vertical: false,
              width: Math.max(first.width, second.width),
              height: first.height + second.height + kerf,
            });
          }
        }
      }
    }

    let minimumHeight = Infinity;
    groups[mask] = [...byWidth.values()].sort((a, b) => a.width - b.width).filter((group) => {
      if (group.height >= minimumHeight) return false;
      minimumHeight = group.height;
      return true;
    });
  }
  return { groups, areas, full };
}

export function groupForOffcut(
  parts: Part[], slab: Rectangle, kerf: number, options: {
    minimumArea: number;
    minimumWidth: number;
    minimumOffcut: Rectangle;
    compare: (a: Rectangle, b: Rectangle) => number;
  },
): GroupedLayout | undefined {
  const { groups, areas, full } = envelopes(parts, slab, kerf);
  const visited = new Set<string>();
  const partial: GroupedLayout = { placed: [], offcuts: [], cuts: [] };
  const { compare, minimumWidth } = options;
  const searchLimit = minimumWidth > 0 ? 6000 : Infinity;
  let { minimumOffcut, minimumArea } = options;
  let best: GroupedLayout | undefined;

  function carve(mask: number, block: Rectangle) {
    const availableArea = block.width * block.height;
    if (availableArea - areas[mask] < minimumArea || compare(block, minimumOffcut) > 0) return;
    if (visited.size >= searchLimit) return;
    if (mask === 0) {
      if (best && compare(block, minimumOffcut) === 0 && partial.cuts.length >= best.cuts.length) return;
      minimumOffcut = block;
      if (minimumWidth === 0) minimumArea = availableArea;
      else if (Math.min(block.width, block.height) >= minimumWidth) {
        minimumArea = Math.max(block.width, block.height) * minimumWidth;
      }
      best = {
        placed: [...partial.placed],
        cuts: [...partial.cuts],
        offcuts: [...partial.offcuts, block],
      };
      return;
    }

    const key = `${mask}:${block.width}:${block.height}:${partial.cuts.length}`;
    if (visited.has(key)) return;
    visited.add(key);
    for (let subset = mask; subset && visited.size < searchLimit; subset = (subset - 1) & mask) {
      for (const vertical of [true, false]) {
        const dimension = vertical ? 'width' : 'height';
        // Pareto envelopes are ordered by increasing width and decreasing height.
        const options = vertical ? groups[subset] : [...groups[subset]].reverse();
        for (const group of options) {
          if (group.width > block.width || group.height > block.height) continue;
          if (group[dimension] + kerf >= block[dimension]) break;
          const { first, second, cut } = divide(block, group[dimension], vertical, kerf);
          const { placed, offcuts, cuts } = partial;
          const placedCount = placed.length;
          const offcutCount = offcuts.length;
          const cutCount = cuts.length;
          cuts.push(cut);
          const packed = pack(group, first, kerf, partial);
          if (packed) carve(mask ^ subset, second);
          placed.length = placedCount;
          offcuts.length = offcutCount;
          cuts.length = cutCount;
          if (packed) break;
        }
      }
    }
  }

  carve(full, slab);
  return best;
}
