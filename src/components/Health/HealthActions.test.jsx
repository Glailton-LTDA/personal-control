import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import HealthActions from './HealthActions';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: key => key }) }));
describe('secondary health actions', () => {
  it('starts closed, supports escape and restores keyboard focus', () => {
    const { container } = render(<HealthActions><button>Example</button></HealthActions>);
    const details = container.querySelector('details');
    expect(details.open).toBe(false);
    details.open = true;
    fireEvent.keyDown(screen.getByText('Example'), { key: 'ArrowDown' });
    expect(details.open).toBe(true);
    fireEvent.keyDown(screen.getByText('Example'), { key: 'Escape' });
    expect(details.open).toBe(false);
    expect(screen.getByLabelText('health.more_actions')).toHaveFocus();
  });
  it('closes after an action but not after clicking the surrounding surface', () => {
    const action = vi.fn();
    const { container } = render(<HealthActions><button onClick={action}><span>Example</span></button></HealthActions>);
    const details = container.querySelector('details');
    details.open = true;
    fireEvent.click(container.querySelector('.health-secondary-menu'));
    expect(details.open).toBe(true);
    fireEvent.click(screen.getByText('Example'));
    expect(details.open).toBe(false);
    expect(action).toHaveBeenCalledOnce();
  });
});
