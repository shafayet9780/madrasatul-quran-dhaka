import { describe, expect, it } from 'vitest';
import type { FormField, Transport } from './form-config';
import { applyTransport, transportQuestions, transportText, withLaterStops } from './transport-change';

const t = (bengali: string) => ({ bengali, english: bengali });
const fields: FormField[] = [
  { key: 'transport_interest', label: t('আগ্রহী?'), type: 'yesno', required: true, options: [] },
  { key: 'transport_stop', label: t('স্টপ'), type: 'transportStop', required: true, showWhen: { field: 'transport_interest', values: ['yes'] }, options: [] },
  { key: 'transport_area', label: t('এলাকা'), type: 'text', required: true, showWhen: { field: 'transport_stop', values: ['none'] }, options: [] },
];
const snapshot = { sections: [{ key: 'more', title: t('আরও'), fields, groups: [] }] } as never;
const q = transportQuestions(snapshot)!;
const transport: Transport = {
  vehicles: [{ key: 'micro', name: t('মাইক্রো'), monthly: 5000 }],
  routes: [{ key: 'mirpur', name: t('মিরপুর'), area: t('মিরপুর'), vehicle: 'micro', stops: [{ key: 'm10', name: t('মিরপুর ১০') }] }],
} as never;
const allowed = new Set(['mirpur:m10']);

describe('office transport change', () => {
  it('finds the interest, stop and area questions', () => {
    expect([q.interest.key, q.stop.key, q.area?.key]).toEqual(['transport_interest', 'transport_stop', 'transport_area']);
  });

  it('sets a stop, drops a stale area, and clears the stop when transport is not wanted', () => {
    const before = { student: 'ক', transport_interest: 'yes', transport_stop: 'none', transport_area: 'বনানী' };
    expect(applyTransport(before, q, { interest: 'yes', stop: 'mirpur:m10' }, allowed)).toEqual({ student: 'ক', transport_interest: 'yes', transport_stop: 'mirpur:m10' });
    expect(applyTransport(before, q, { interest: 'no' }, allowed)).toEqual({ student: 'ক', transport_interest: 'no' });
    expect(applyTransport({}, q, { interest: 'yes', stop: 'none', area: ' উত্তরা ' }, allowed)).toEqual({ transport_interest: 'yes', transport_stop: 'none', transport_area: 'উত্তরা' });
  });

  it('refuses an unknown stop, a missing stop, or "not on a route" without the area', () => {
    expect(applyTransport({}, q, { interest: 'yes', stop: 'gulshan:g1' }, allowed)).toBeNull();
    expect(applyTransport({}, q, { interest: 'yes' }, allowed)).toBeNull();
    expect(applyTransport({}, q, { interest: 'yes', stop: 'none', area: '  ' }, allowed)).toBeNull();
  });

  it('names a stop added after the guardian’s form version, keeping its own routes first', () => {
    const later: Transport = { ...transport, routes: [{ ...transport.routes[0], stops: [...transport.routes[0].stops, { key: 'm13', name: t('মিরপুর ১৩') }] }] } as never;
    const own = withLaterStops({ transport }, { transport: later }).transport;
    expect(own?.routes[0].stops.map((s) => s.key)).toEqual(['m10', 'm13']);
    expect(transportText({ transport_interest: 'yes', transport_stop: 'mirpur:m13' }, q, own)).toBe('মিরপুর ১৩, মিরপুর রুট (মাইক্রো, মাসিক ৳৫,০০০)');
    expect(transportText({ transport_interest: 'no' }, q, own)).toBe('পরিবহন চায় না');
    expect(transportText({ transport_interest: 'yes', transport_stop: 'none', transport_area: 'বনানী' }, q, own)).toBe('আমার এলাকা কোনো রুটে নেই: বনানী');
  });
});
