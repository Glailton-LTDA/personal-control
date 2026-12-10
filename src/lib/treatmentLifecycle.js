// Server-authoritative, additive metadata: persisted status stays compatible
// with clients and historical dose writes. Manual finish has precedence.
export function treatmentDisplayStatus(record) {
  if (record.status === 'finished') return 'finished';
  return record.period_ended === true ? 'period_ended' : record.status;
}
