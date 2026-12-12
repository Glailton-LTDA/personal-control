import { expect, it } from 'vitest';
import { treatmentDisplayStatus } from './treatmentLifecycle';
it.each([
 [{status:'active',period_ended:true},'period_ended'],
 [{status:'paused',period_ended:true},'period_ended'],
 [{status:'active',period_ended:false},'active'],
 [{status:'active'},'active'],
 [{status:'active',period_ended:'true'},'active'],
 [{status:'paused'},'paused'],
 [{status:'finished',period_ended:true},'finished'],
])('classifies server lifecycle metadata %j', (record, expected) => {
 expect(treatmentDisplayStatus(record)).toBe(expected);
});
