import { AlertTriangle, CheckCircle2, Server, Thermometer, Zap } from 'lucide-react';
import type { MetricAction } from '@opsorama/react/ui';
import { datacenterInletLimit, datacenterRecords, peakInletRack, type DatacenterFacilityState } from '../../../examples/datacenter-data';
import type { HudMetric } from '../example-hud';

export type DatacenterMetricId = 'cpu' | 'load' | 'inlet' | 'alerts';

/** The rack whose inlet reads highest; the inlet panel inspects it. */
export const datacenterPeakRack = (state: DatacenterFacilityState) => peakInletRack(state);

/** Four short panels for the top of the datacenter HUD. The viewport supplies the detail each one opens. */
export function datacenterHudMetrics(state: DatacenterFacilityState, actions: Readonly<Record<DatacenterMetricId, MetricAction>>): readonly HudMetric[] {
  const { incidents, records } = state;
  const { inlet: peakInlet } = datacenterPeakRack(state);
  const inletMargin = peakInlet - datacenterInletLimit, inletTone = inletMargin > 0 ? 'critical' : 'success';
  const rackLoad = records.reduce((sum, rack) => sum + rack.power, 0);
  const meanCpu = records.reduce((sum, rack) => sum + rack.load, 0) / records.length;
  const critical = incidents.filter(incident => incident.severity === 'critical').length, warning = incidents.length - critical;
  return [
    { id: 'cpu', title: 'Facility CPU', value: meanCpu, formatValue: value => Number(value).toFixed(0), unit: '%', tone: 'info', visual: { kind: 'capacity', max: 100 }, comparison: `${datacenterRecords.length} racks across four halls`, action: actions.cpu, icon: <Server size={16} /> },
    { id: 'load', title: 'Rack load', value: rackLoad, formatValue: value => Number(value).toFixed(1), unit: 'kW', tone: 'info', visual: { kind: 'trend', points: [...state.history], label: state.historyLabel }, comparison: state.mode === 'live' ? 'Simulated readings · last minute' : 'Mock readings', action: actions.load, icon: <Zap size={16} /> },
    { id: 'inlet', title: 'Peak inlet', value: peakInlet, formatValue: value => Number(value).toFixed(1), unit: '°C', tone: inletTone, delta: { label: `${Math.abs(inletMargin).toFixed(1)} °C ${inletMargin > 0 ? 'over' : 'under'} limit`, direction: inletMargin > 0 ? 'up' : 'down', tone: inletTone }, comparison: state.incidents.some(incident => incident.id === 'thermal') ? 'Inlet alert active' : state.mode === 'live' ? 'Within policy' : 'Recovered snapshot', action: actions.inlet, icon: <Thermometer size={16} /> },
    { id: 'alerts', title: 'Open alerts', value: incidents.length, tone: critical ? 'critical' : warning ? 'warning' : 'success', comparison: incidents.length ? [critical && `${critical} critical`, warning && `${warning} warning`].filter(Boolean).join(' · ') : 'All recovered', action: actions.alerts, icon: incidents.length ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} /> },
  ];
}
