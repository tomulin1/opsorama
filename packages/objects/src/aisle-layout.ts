/** Dimensions of two matching equipment rows. All lengths are in local metres before node transforms. */
export interface AisleOptions {
  /** Clear passage along z between the opposing equipment fronts. Range 1.2–2.4, default 1.8. */
  width?: number;
  /** Contiguous bays in increasing x order, mirrored on the two sides. Default four 0.86 × 2.164 m racks. */
  bays?: readonly {
    /** Occupied width along x, 0.2–1.2 m. */ width: number;
    /** Equipment height from the floor, 1.6–2.8 m. */ height: number;
  }[];
}

const defaultBays = Array.from({ length: 4 }, () => ({ width: .86, height: 2.164 }));

/**
 * Plan an aisle around the centre of its floor. Returns the clear width, equipment run length,
 * roof underside and each equipment centre along x. Place matching equipment on both sides.
 * The run accepts 1–40 bays. The roof clears the tallest bay by at least 0.1 m and stands at least 2.2 m high.
 */
export function aisleLayout(options: AisleOptions = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('options.aisle must be an object with width and/or bays.');
  const { width = 1.8, bays = defaultBays } = options;
  if (!Number.isFinite(width) || width < 1.2 || width > 2.4) throw new Error('options.aisle.width must be from 1.2 to 2.4 metres.');
  if (!Array.isArray(bays) || !bays.length || bays.length > 40) throw new Error('options.aisle.bays must contain 1–40 equipment bays.');
  let length = 0, roofY = 2.2;
  const positions: { x: number; width: number; height: number }[] = [];
  for (let index = 0; index < bays.length; index++) {
    const bay = bays[index];
    if (!bay || !Number.isFinite(bay.width) || bay.width < .2 || bay.width > 1.2 || !Number.isFinite(bay.height) || bay.height < 1.6 || bay.height > 2.8) {
      throw new Error(`options.aisle.bays[${index}] needs width 0.2–1.2 and height 1.6–2.8 in metres.`);
    }
    positions.push({ x: length + bay.width / 2, width: bay.width, height: bay.height });
    length += bay.width;
    roofY = Math.max(roofY, bay.height + .1);
  }
  for (const bay of positions) bay.x -= length / 2;
  return { width, length, roofY, bays: positions };
}
