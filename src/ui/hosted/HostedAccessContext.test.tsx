// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HostedAccessContext, useHostedAccess } from './HostedAccessContext';

function DefaultContextProbe() {
  return (
    <HostedAccessContext.Consumer>
      {(value) => <p>{value === null ? 'No hosted provider' : 'Hosted provider present'}</p>}
    </HostedAccessContext.Consumer>
  );
}

function RequiredContextProbe() {
  useHostedAccess();
  return <p>Unreachable hosted consumer</p>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('HostedAccessContext provider contract', () => {
  it('defaults to null so absence cannot be mistaken for a hosted grant', () => {
    render(<DefaultContextProbe />);

    expect(screen.getByText('No hosted provider')).toBeTruthy();
  });

  it('throws at a consumer that is missing the access gate instead of silently authorizing it', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() => render(<RequiredContextProbe />)).toThrowError(
      'useHostedAccess must be used inside HostedAccessGate.',
    );
    expect(screen.queryByText('Unreachable hosted consumer')).toBeNull();
    expect(consoleError).toHaveBeenCalled();
  });
});
