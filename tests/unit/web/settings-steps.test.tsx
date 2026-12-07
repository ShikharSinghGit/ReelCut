import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROJECT_SETTINGS } from '@reelai/shared-types';
import { FormatStep, StyleStep } from '@/features/project-wizard/settings-steps';

describe('FormatStep', () => {
  it('disables resolutions above the device limit and says why', () => {
    render(<FormatStep settings={DEFAULT_PROJECT_SETTINGS} update={vi.fn()} maxResolution="1080p" />);
    expect(screen.getByRole('radio', { name: /1080p/ })).toBeEnabled();
    const uhd = screen.getByRole('radio', { name: /2160p/ });
    expect(uhd).toBeDisabled();
    expect(uhd).toHaveAttribute('title', 'This device can export up to 1080p.');
  });

  it('shows output dimensions for the chosen aspect ratio', () => {
    render(<FormatStep settings={{ ...DEFAULT_PROJECT_SETTINGS, aspectRatio: '4:5' }} update={vi.fn()} maxResolution={null} />);
    expect(screen.getByRole('radio', { name: /1080p/ })).toHaveTextContent('1080×1350');
  });

  it('reports changes through update', async () => {
    const update = vi.fn();
    render(<FormatStep settings={DEFAULT_PROJECT_SETTINGS} update={update} maxResolution={null} />);
    await userEvent.click(screen.getByRole('radio', { name: /16:9/ }));
    expect(update).toHaveBeenCalledWith('aspectRatio', '16:9');
    await userEvent.click(screen.getByRole('button', { name: '60s' }));
    expect(update).toHaveBeenCalledWith('targetDurationSec', 60);
  });
});

describe('StyleStep', () => {
  it('labels the intensity slider for screen readers', () => {
    render(<StyleStep settings={{ ...DEFAULT_PROJECT_SETTINGS, aiIntensity: 0.8 }} update={vi.fn()} />);
    expect(screen.getByRole('slider', { name: 'AI intensity' })).toHaveAttribute('aria-valuetext', '80 percent, Bold');
    expect(screen.getByRole('radiogroup', { name: 'Editing style' })).toBeInTheDocument();
  });
});
