import { ParkingDashboard } from '@/features/parking/ParkingDashboard';
import { exampleMetadata } from '@/features/examples/catalog';
export const metadata = exampleMetadata('/examples/parking');
export default function ParkingPage() { return <ParkingDashboard />; }
