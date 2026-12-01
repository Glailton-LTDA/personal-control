import React from 'react';
import InvestmentDashboard from './InvestmentDashboard';
import InvestmentList from './InvestmentList';
import InvestmentSettings from './InvestmentSettings';

export default function Investments({ user, refreshKey, mode, showValues = true }) {
  return (
    <div key={`${user?.id}:${refreshKey ?? 0}:${mode}`} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, height: '100%' }}>
      {mode === 'dashboard' && <InvestmentDashboard user={user} showValues={showValues} />}
      {mode === 'list' && <InvestmentList user={user} showValues={showValues} />}
      {mode === 'settings' && <InvestmentSettings user={user} />}
    </div>
  );
}
