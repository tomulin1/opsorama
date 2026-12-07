import type { AnchorDescriptor, Bounds, MaterialRole, NodeSample, ObjectDescriptor, OptionDescriptor, PaletteRoleUse, StateDescriptor, VisualState } from '@opsorama/core';

/** Descriptors for the parking batch and the passenger car; every entry is checked against its factory in tests. */
const EVIDENCE_TESTS = ['tests/parking-objects.test.ts', 'tests/catalog-descriptors.test.ts', 'apps/site/e2e/parking.spec.ts'];
const REBUILD = 'Field changes rebuild the model and keep the root position; transform changes do not rebuild.';
const TRANSFORM_OPTION: OptionDescriptor = { field: 'position / rotation / scale', type: 'Vec3', default: 'origin', update: 'transform', description: 'Root transform; scale resizes the whole model, never a quantity, and a new position is interpolated (see motion).' };
const TRANSFORM_MOTION = 'A new record position interpolates toward the target while motion is on; paused, motion-off and reduced motion show the target immediately. Routes and controllers own the transform when present.';
const STATIC_POLICY = 'No local animation; the scene clock and motion gates apply to transform interpolation only.';
const ALL_STATES: readonly VisualState[] = ['normal', 'busy', 'warning', 'critical', 'inactive'];

const noStatus = (what: string): StateDescriptor => ({
  shown: ['normal'], unchanged: ['busy', 'warning', 'critical', 'inactive'],
  parts: `The ${what} has no status tint.`, alternative: 'Use the node label, a parking-bay lamp or map pin nearby, or the host HTML record view.',
});
const lampStates = (shown: readonly VisualState[], parts: string, alternative: string): StateDescriptor => ({ shown, unchanged: ALL_STATES.filter(state => !shown.includes(state)), parts, alternative });
const stateRoles = (shown: readonly VisualState[], parts: string): PaletteRoleUse[] => shown.map(state => state === 'normal' ? { role: 'normal' as const, parts } : { role: state, parts, when: { state } });
const stateOption: OptionDescriptor = { field: 'state', type: 'VisualState', default: 'normal', update: 'rebuild', description: 'Host status shown by the lamp or strip; see states. Unsupported values use the normal appearance.', samples: ALL_STATES.map(state => ({ state })) };

interface ParkingEntry {
  asset: string; name: string; category?: string; purpose: string; bounds: Bounds; note: string; largest?: { node: NodeSample; bounds: Bounds };
  colorRole: MaterialRole; colorParts: string; roles: readonly PaletteRoleUse[]; fixed?: string;
  options?: readonly OptionDescriptor[]; states: StateDescriptor; staticPose: string; locomotion?: string;
  anchors: readonly AnchorDescriptor[]; relationships: string; hit: string; textures?: string; examples?: readonly string[]; limits: readonly string[];
}
const parking = (entry: ParkingEntry): ObjectDescriptor => Object.freeze({
  asset: entry.asset, name: entry.name, category: entry.category ?? 'Parking', version: 1, purpose: entry.purpose,
  geometry: { units: 'metres', pivot: 'base-center', forward: '+z', up: '+y', bounds: entry.bounds, ...(entry.largest ? { largest: entry.largest } : {}), note: entry.note },
  palette: { colorRole: entry.colorRole, roles: entry.roles, ...(entry.fixed ? { fixed: entry.fixed } : {}) },
  customization: [
    { field: 'color', type: 'CSS #RRGGBB', default: `${entry.colorRole} role`, update: 'rebuild', description: `Compatibility shortcut for ${entry.colorParts} (${entry.colorRole} role); materials.${entry.colorRole} wins over it.`, samples: [{ color: '#aa5533' }] },
    { field: 'materials', type: 'MaterialOverrides', default: 'inherit', update: 'rebuild', description: 'Partial instance roles over the scene palette; unspecified roles keep the model defaults.', samples: [{ materials: { [entry.roles[1].role]: '#123456' } }] },
    ...entry.options ?? [],
    TRANSFORM_OPTION,
  ],
  states: entry.states,
  motion: { animation: 'none', ...(entry.locomotion ? { locomotion: entry.locomotion } : {}), staticPose: entry.staticPose, transform: TRANSFORM_MOTION, policy: STATIC_POLICY },
  interaction: { selectable: 'Selectable when the node has an entityId or selectable: true.', hit: entry.hit, anchors: entry.anchors, slots: [], relationships: entry.relationships },
  lifecycle: {
    ownership: 'instance', textures: entry.textures ?? 'None.', animator: entry.locomotion !== undefined, update: REBUILD,
    disposal: `disposeObject releases every geometry and material${entry.textures ? ' and label texture' : ''}${entry.locomotion ? ' and clears the steering animator' : ''}; no subscriptions or timers.`,
  },
  evidence: { examples: [`/docs/objects/${entry.asset}`, ...(entry.examples ?? ['/examples/parking'])], tests: EVIDENCE_TESTS, limits: entry.limits },
} satisfies ObjectDescriptor);

const surfaceLabelOption = (what: string): OptionDescriptor => ({ field: 'options.surfaceLabel', type: 'SurfaceLabel', default: 'none', update: 'rebuild', description: `Text or SVG artwork on ${what}.` });

export const carDescriptor = parking({
  asset: 'car', name: 'Car', category: 'Vehicles', purpose: 'A passenger car, hatchback, sedan or SUV, for car parks, streets, drop-off lanes and charging bays. Who owns it, its registration and its booking stay host data.',
  bounds: { min: [-1, 0, -2.09], max: [1, 1.48, 2.09] },
  largest: { node: { variant: 'sedan' }, bounds: { min: [-1.02, 0, -2.39], max: [1.02, 1.45, 2.39] } },
  note: 'Faces +z. Hatchback 4.1 × 1.78 × 1.48 m, sedan 4.7 × 1.82 × 1.45 m, SUV 4.6 × 1.9 × 1.72 m (bounds include the mirrors). Each fits a 2.5 × 5 m parking bay; attach it to a parking-bay vehicle anchor to park it nose in. The driver anchor is on the left (+x) side.',
  colorRole: 'accent', colorParts: 'the paint',
  roles: [
    { role: 'accent', parts: 'Body, roof and mirrors (the paint)' },
    { role: 'glass', parts: 'Windows' },
    { role: 'trim', parts: 'Bumpers, grille and door handles' },
    { role: 'text', parts: 'Number plates' },
    { role: 'screen', parts: 'Wheel arches and the placeholder registration' },
  ],
  fixed: 'Tires, hubs, headlights and red tail lights keep natural tones.',
  options: [
    { field: 'variant', type: "'hatchback' | 'sedan' | 'suv'", default: 'hatchback', update: 'rebuild', description: 'Body style and size; see the geometry note.', samples: [{ variant: 'sedan' }, { variant: 'suv' }] },
    surfaceLabelOption('the rear number plate, such as a host-supplied registration; it replaces the placeholder'),
    { field: 'localMotion', type: 'boolean', default: 'true', update: 'rebuild', description: 'False builds the car without its steering animator, so the front wheels stay straight. A true value cannot override scene motion, pause or reduced-motion gates.', samples: [{ localMotion: false }] },
  ],
  states: noStatus('car'),
  staticPose: 'Wheels straight; the car never moves on its own.',
  locomotion: 'The two front wheels (car-steering-pivot) steer along the driven curve, atan(wheelbase * turnRate / speed) with the variant wheelbase (2.55–2.85 m), up to 0.6 rad either way; they keep their angle at stops and turn straight when the route or controller ends. The tires do not roll.',
  anchors: [
    { name: 'driver', purpose: 'Ground point beside the driver door on the left (+x) side, where a person gets in or out.' },
    { name: 'charge-port', purpose: 'Charging flap on the right front wing, for a cable from an EV charger; a rapid-charger in variant plugged reaches it when the car is parked nose in at the charger bay anchor.' },
    { name: 'plate', purpose: 'Centre of the rear number plate.' },
    { name: 'top', purpose: 'Roof centre, for a label.' },
  ],
  hit: 'Every visible mesh of the car.',
  relationships: 'Park it on a parking-bay vehicle anchor or a carport bay anchor, or give it a route along an aisle; the route owns the root and heading while the front wheels steer. The host owns the vehicle record, registration, session and payment.',
  textures: 'Rear plate artwork only, owned by the instance.',
  examples: ['/examples/parking'],
  limits: ['Doors, boot and lights do not open or switch.', 'No status tint; parking status belongs to the bay lamp.', 'One registration surface at the rear; the front plate stays plain.'],
});

export const parkingBayDescriptor = parking({
  asset: 'parking-bay', name: 'Parking bay', purpose: 'One 2.5 × 5 m parking space with lines, a wheel stop, an in-ground sensor and a guidance lamp that shows the bay status, for occupancy and reservation boards.',
  bounds: { min: [-1.3, 0, -2.5], max: [1.3, 1.29, 2.5] },
  note: 'Open toward the aisle at +z; the head line, wheel stop and the 1.2 m lamp post are at −z. Lines are 0.1 m wide and centred on the bay edges, so neighbours placed 2.5 m apart share them. The paint lies a few millimetres above the ground; place the bay on asphalt terrain or plain ground.',
  colorRole: 'accent', colorParts: 'the mouth stripe and the symbol',
  roles: [
    { role: 'accent', parts: 'Mouth stripe, wheel-stop bands and the variant symbol' },
    { role: 'surface', parts: 'Bay surface' },
    { role: 'text', parts: 'Side and head lines' },
    { role: 'structure', parts: 'Wheel stop' },
    { role: 'trim', parts: 'Lamp post and foot' },
    { role: 'screen', parts: 'In-ground sensor' },
    ...stateRoles(ALL_STATES, 'Guidance lamp'),
  ],
  options: [
    { field: 'variant', type: "'standard' | 'accessible' | 'ev' | 'reserved'", default: 'standard', update: 'rebuild', description: 'Painted bay type: plain, a wheelchair symbol (blue), a charging bolt (green) or an R for reserved bays (violet). The type is paint only; who may use the bay is host data.', samples: [{ variant: 'accessible' }, { variant: 'ev' }, { variant: 'reserved' }] },
    surfaceLabelOption('the ground at the mouth of the bay, such as a painted bay number read from the aisle'),
    stateOption,
  ],
  states: lampStates(ALL_STATES, 'Only the guidance lamp: normal green (free), busy blue (occupied), warning amber (for example an overstay or a car in the wrong bay), critical red (blocked or sensor fault), inactive unlit grey (closed). The paint never changes with the state.', 'Show the status and the reservation in the node label or the host HTML list; the symbol and the painted number do not depend on color.'),
  staticPose: 'Always static; the lamp is lit in the state color without blinking.',
  anchors: [
    { name: 'vehicle', purpose: 'Bay centre, turned to face −z: a car attached here parks nose in.' },
    { name: 'lock', purpose: 'Ground point in the bay mouth for a bay-lock.' },
    { name: 'entry', purpose: 'Aisle point 2.5 m in front of the mouth, where a car starts to turn in.' },
    { name: 'lamp', purpose: 'Above the guidance lamp, for a label or marker.' },
    { name: 'number', purpose: 'Centre of the painted number area at the mouth.' },
  ],
  hit: 'Every visible mesh of the bay, including the painted surface.',
  relationships: 'Line bays up 2.5 m apart along an aisle and attach cars to the vehicle anchor and bay locks to the lock anchor. The host owns occupancy (from sensors or cameras), reservations, permits and tariffs, and sets the state.',
  textures: 'Painted number artwork only, owned by the instance.',
  limits: ['Fixed 2.5 × 5 m size; no angled bays.', 'Accessible bays have no separate access aisle; leave a gap or paint one with a zone.', 'The lamp shows one state; reservation status needs a label, a bay-lock or the host list.'],
});

export const bayLockDescriptor = parking({
  asset: 'bay-lock', name: 'Bay lock', purpose: 'A fold-down reservation lock that keeps a bay free until its booked car arrives, raised or lowered.',
  bounds: { min: [-.31, 0, -.28], max: [.31, .574, .28] },
  note: 'A 0.62 × 0.56 m base plate with a 0.44 m wide hoop hinged at z −0.2; raised it stands 0.57 m tall, lowered it lies flat toward +z at 0.14 m. Attach it to a parking-bay lock anchor.',
  colorRole: 'accent', colorParts: 'the hoop',
  roles: [
    { role: 'accent', parts: 'Hoop' },
    { role: 'structure', parts: 'Base plate and housing' },
    { role: 'trim', parts: 'Reflectors and keyhole' },
  ],
  options: [{ field: 'variant', type: "'raised' | 'lowered'", default: 'raised', update: 'rebuild', description: 'Hoop up, blocking the bay, or folded flat so a car can park over it. The host switches it from its reservation or access system.', samples: [{ variant: 'lowered' }] }],
  states: noStatus('bay lock'),
  staticPose: 'Always static; switching the variant rebuilds the lock without a folding animation.',
  anchors: [{ name: 'top', purpose: 'Top of the hoop, for a label.' }],
  hit: 'Every visible mesh of the lock.',
  relationships: 'Attach to a parking-bay lock anchor. The host lowers it when the reservation holder arrives (plate recognition, an app or a code) and raises it when the car leaves.',
  limits: ['No folding animation or remote control.', 'No status tint; a lock fault belongs to the bay state or a label.'],
});

export const payStationDescriptor = parking({
  asset: 'pay-station', name: 'Pay station', purpose: 'A parking pay station with a screen, keypad, card reader and ticket slot, and a status strip for service alerts.',
  bounds: { min: [-.36, 0, -.26], max: [.36, 1.72, .261] },
  note: 'A 0.62 × 0.42 m kiosk on a 0.72 m plinth, 1.72 m tall, facing +z; the screen is at 1.28 m.',
  colorRole: 'accent', colorParts: 'the header',
  roles: [
    { role: 'accent', parts: 'Header' },
    { role: 'surface', parts: 'Body' },
    { role: 'structure', parts: 'Plinth, card reader and change tray' },
    { role: 'trim', parts: 'Keypad' },
    { role: 'screen', parts: 'Screen and slots' },
    { role: 'text', parts: 'Header P and placeholder screen rows' },
    ...stateRoles(['normal', 'warning', 'critical', 'inactive'], 'Status strip'),
  ],
  options: [surfaceLabelOption('the screen, such as a host-supplied tariff or message; it replaces the placeholder rows'), stateOption],
  states: lampStates(['normal', 'warning', 'critical', 'inactive'], 'Only the status strip: normal green (in service), warning amber (for example low receipt paper), critical red (out of order), inactive unlit (switched off). busy looks like normal.', 'Name the fault in the node label or the host HTML list.'),
  staticPose: 'Always static.',
  anchors: [
    { name: 'customer', purpose: 'Ground point in front of the screen, where a person pays.' },
    { name: 'screen', purpose: 'Centre of the screen.' },
    { name: 'top', purpose: 'Top of the header, for a label.' },
  ],
  hit: 'Every visible mesh of the kiosk.',
  relationships: 'Place near pedestrian exits; the host owns tariffs, payments, receipts and service tickets.',
  textures: 'Screen artwork only, owned by the instance.',
  limits: ['No payment, ticket or tariff logic.'],
});

export const rapidChargerDescriptor = parking({
  asset: 'rapid-charger', name: 'Rapid charger', purpose: 'A DC rapid charger column with a large screen, two holstered connectors and light strips for the charging state, for EV hubs, car parks and fleet depots.',
  bounds: { min: [-.44, 0, -.33], max: [.44, 2.1, .33] },
  largest: { node: { variant: 'plugged' }, bounds: { min: [-.45, 0, -.33], max: [1.13, 2.1, 1.48] } },
  note: 'A rounded 0.72 × 0.5 m column on a 0.88 × 0.66 m plinth, 2.1 m tall, facing +z; connectors hang on both sides (0.88 m across). The screen is centred at 1.42 m. The bay anchor marks the centre of a 5 m bay in front. Variant plugged runs the +x cable to RAPID_CHARGER.port, 1.4 m in front and 0.9 m to the +x side, where a car parked nose in at the bay anchor has its charge port.',
  colorRole: 'accent', colorParts: 'the crown',
  roles: [
    { role: 'accent', parts: 'Crown' },
    { role: 'surface', parts: 'Column' },
    { role: 'structure', parts: 'Plinth and holsters' },
    { role: 'trim', parts: 'Vent' },
    { role: 'screen', parts: 'Screen, connectors and cables' },
    { role: 'text', parts: 'Lightning mark and placeholder screen rows' },
    ...stateRoles(['normal', 'busy', 'warning', 'critical', 'inactive'], 'Front light strips'),
  ],
  options: [
    { field: 'variant', type: "'holstered' | 'plugged'", default: 'holstered', update: 'rebuild', description: 'Both connectors in their holsters, or the +x connector plugged into a car at the bay: its cable runs to RAPID_CHARGER.port. The host sets it from the charging session.', samples: [{ variant: 'plugged' }] },
    surfaceLabelOption('the screen, such as host-supplied power, price or a message; it replaces the placeholder rows'), stateOption,
  ],
  states: lampStates(['normal', 'busy', 'warning', 'critical', 'inactive'], 'Only the two front light strips: normal green (available), busy blue (charging), warning amber (for example a finished car still plugged in), critical red (fault), inactive unlit (off or held for a booking).', 'Name the session or fault in the node label or the host HTML list.'),
  staticPose: 'Always static; switching the variant rebuilds the cable without an animation.',
  anchors: [
    { name: 'plug', purpose: 'Connector on the +x side, where a cable meets a car charge port.' },
    { name: 'screen', purpose: 'Centre of the screen.' },
    { name: 'bay', purpose: 'Ground point at the centre of a 5 m bay in front of the charger.' },
    { name: 'top', purpose: 'Top of the crown, for a label.' },
  ],
  hit: 'Every visible mesh of the charger.',
  relationships: 'Stand it at the head of a parking-bay (variant ev); the host owns charging sessions, power, pricing and faults.',
  textures: 'Screen artwork only, owned by the instance.',
  limits: ['No charging, power or payment logic.', 'The plugged cable ends at a fixed point for a car parked nose in at the bay anchor; it does not follow other positions or body styles exactly.'],
});

export const parkingSignDescriptor = parking({
  asset: 'parking-sign', name: 'Parking guidance sign', purpose: 'A two-post guidance sign with a P field and an LED display for free spaces per zone or level.',
  bounds: { min: [-1.25, 0, -.18], max: [1.25, 3.2, .18] },
  note: 'Posts 2.1 m apart carry a 2.5 × 1.3 m panel centred at 2.55 m, facing +z. The display covers the right 1.5 × 1.1 m.',
  colorRole: 'accent', colorParts: 'the P field',
  roles: [
    { role: 'accent', parts: 'P field' },
    { role: 'trim', parts: 'Panel housing' },
    { role: 'structure', parts: 'Posts and feet' },
    { role: 'screen', parts: 'LED display' },
    { role: 'text', parts: 'P mark' },
  ],
  fixed: 'Placeholder rows are dim amber.',
  options: [surfaceLabelOption('the display, up to six lines such as host-supplied free-space counts per zone; it replaces the placeholder rows')],
  states: noStatus('guidance sign'),
  staticPose: 'Always static.',
  anchors: [
    { name: 'display', purpose: 'Centre of the LED display.' },
    { name: 'top', purpose: 'Top of the panel, for a label.' },
  ],
  hit: 'Every visible mesh of the sign.',
  relationships: 'Stand it at the entrance or a junction, facing arriving cars. The host computes the counts and writes them into the surface label.',
  textures: 'Display artwork only, owned by the instance.',
  limits: ['No arrows or counting logic; write them in the artwork.'],
});

export const carportDescriptor = parking({
  asset: 'carport', name: 'Solar carport', purpose: 'A solar canopy over four parking bays, with columns behind the bay heads and downlights, for covered and EV parking.',
  bounds: { min: [-5.02, 0, -2.9], max: [5.02, 3.105, 2.964] },
  note: '10 × 5.8 m canopy over four 2.5 m bays centred on the origin; columns stand 2.65 m behind the centre (−z), and the canopy rises from 2.55 m at the back to 3.05 m over the aisle (+z). Place it over four parking-bay nodes at x −3.75, −1.25, 1.25 and 3.75.',
  colorRole: 'accent', colorParts: 'the PV modules',
  roles: [
    { role: 'accent', parts: 'PV modules' },
    { role: 'structure', parts: 'Columns and beams' },
    { role: 'trim', parts: 'Footings, purlins and fascia' },
  ],
  fixed: 'Downlights are warm white.',
  states: noStatus('carport'),
  staticPose: 'Always static; the downlights are always lit.',
  anchors: [
    ...[0, 1, 2, 3].map(i => ({ name: `bay-${i}`, purpose: `Ground centre of bay ${i + 1} from −x, turned to face −z like the parking-bay vehicle anchor.` })),
    { name: 'top', purpose: 'Above the canopy, for a label.' },
  ],
  hit: 'Every visible mesh of the carport.',
  relationships: 'Cover a row of parking bays and pair it with EV chargers at the bay heads. The host owns generation, charging and bookings.',
  limits: ['Fixed four-bay size.', 'The modules do not encode power output.'],
});

export const parkingDescriptors: Readonly<Record<string, ObjectDescriptor>> = Object.freeze(Object.fromEntries([
  carDescriptor, parkingBayDescriptor, bayLockDescriptor, payStationDescriptor, rapidChargerDescriptor, parkingSignDescriptor, carportDescriptor,
].map(descriptor => [descriptor.asset, descriptor])));
