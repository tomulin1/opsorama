# Domain recipe: car park

Updated: December 6, 2026. Status: working local example at `/examples/parking` (Domain 30).

## User and spatial meaning

A car park operator or a facility manager sees one 42-bay surface car park. They answer: how full is each zone and how many bays are free, which bookings are due, late, arrived or released, and which bays, chargers and pay stations need someone (a wrong car in a booked bay, an overstay, a car that finished charging, a pay station low on paper or out of order).

The scene is an illustrative plan, not a measured site. Four rows of 2.5 × 5 m bays face two aisles; a lane on the east side leads to the entry and exit barriers, and a column of four rapid-charging bays opens onto that lane.

| Zone | What the models show |
| --- | --- |
| A · Short stay | Ten bays by the walkway, two of them accessible; pay stations on the walkway |
| B · Pre-booked | Ten bookable bays with a painted R and a fold-down bay lock each |
| C · Long stay | Ten bays for season and day tickets; a closed bay gets a traffic cone |
| D · EV charging | Eight EV bays under two solar carports, with a 22 kW charger (`ev-charger`) at the head of each bay |
| E · Rapid charging | Four EV bays east of the lane, each with a 150 kW DC rapid charger (`rapid-charger`) whose screen shows the session |
| Entrance | A two-lane street of `road` tiles with a T-junction and `sidewalk` curbs, a two-lane driveway with room for two waiting cars through the entry and exit barriers (catalog `gate`), through traffic on the street, and a guidance sign with the free bays per zone |

## How the scene encodes the data

- **Bay lamp** (`parking-bay` state): green free, blue occupied, amber when something needs attention (an overstay, a car idle at a charger), red for a host alert (a car that is not on the booking), unlit when a booking holds the bay or the bay is closed. The label and the panels name the reason, so meaning never depends on color alone.
- **Car** (`car`, attached to the bay's `vehicle` anchor): one per occupied bay, with the registration on the rear plate. Body style and paint are derived from the plate, so a car looks the same in every snapshot.
- **Bay lock** (`bay-lock`): raised while a booking holds the bay (upcoming, arriving now, late), lowered for the holder, after the booking and for walk-ins when the bay is not booked.
- **EV charger** (`ev-charger` state) and **rapid charger** (`rapid-charger` state and screen label): busy while charging, warning when the car has finished but still blocks the charger, inactive while a charging slot is held, normal when free. A rapid charger with a car in its bay is in variant `plugged`: its cable runs to the car's charge port.
- **Pay station** (`pay-station` state): normal in service, warning for low receipt paper, critical out of order; the screen shows a host message.
- **Guidance sign** (`parking-sign` surface label): free bays per zone, computed from the same snapshot; held, closed and occupied bays are not free.
- A car circles the aisles while six or fewer bays are free, three cars drive along the street, and two people walk to the pay stations; all are illustrative.

## Appearance

The scene uses the examples' shared graphics: `exampleAssets` (industrial finishes: asphalt grain, painted car bodies shaded from the sills up and sky-tinted glazing), ambient occlusion, a sky and the `balanced` quality profile. The lighting follows the snapshot clock (`snapshotLighting`): overcast in the morning, daylight at midday and dusk in the evening. The Graphics control beside the zoom changes quality and effects live.

## Data

`apps/site/src/features/parking/model.ts` defines the host records:

- **Bays**: id, zone and painted type (standard, accessible, EV, bookable); the occupant from sensors and plate recognition (plate, since, entitlement, paid until, charging); a closure reason; a host alert.
- **Bookings** (reservation system): bay, holder, plate, window, channel (app, website, fleet account) and status (upcoming, arriving now, late, arrived, completed, no-show, cancelled).
- **Pay stations** and **barriers**: service status, payments, entries and exits today, waiting cars.

Three mock snapshots (morning arrivals, busy midday, evening) are held in a push source. The live feed (`liveParking` in `features/example-live.ts`) runs the clock and, while a car waits at the entry, opens the barrier at 0:19 and reports the car's movement (`CarMovement` in the snapshot): it drives along `arrivalRoute` to the first free short-stay bay and parks there while the next car moves up; at 2:20 it backs out and leaves along `departureRoute` through the exit barrier to the street. Each boom is up only while a car passes it, and the occupancy, the guidance sign and the entry and exit counters follow the same snapshot.

## Boundaries

The page never changes bookings, locks, barriers or payments; the host replaces the snapshot after its own systems confirm a change. Plates and names are fictional mock data; real registrations are personal data that stay in the host's systems.

## Catalog objects

`car` (a rounded, current body style) is in the vehicles kit and `ev-charger` in the energy kit; `parking-bay`, `bay-lock`, `pay-station`, `rapid-charger`, `parking-sign` and `carport` form the parking kit (`@opsorama/objects/parking`). Their descriptors are in `packages/objects/src/parking-descriptors.ts`.
