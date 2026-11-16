// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { EngineConnection } from './generalImageConnection';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GeneralImageConnectionStatus } from './GeneralImageConnectionStatus';
import { ENGINE_CONNECTION_COPY as COPY } from './generalImageConnectionCopy';

const absent = vi.hoisted(() => ({ phase: 'absent', worker: null } as { phase: EngineConnection['phase']; worker: EngineConnection['worker'] }));
vi.mock('./generalImageConnection', () => ({ generalImageConnection: {
  subscribe: () => () => undefined,
  get: () => absent,
  discover: vi.fn(async () => {}), connect: vi.fn(async () => {}),
} }));
afterEach(() => { absent.phase = 'absent'; absent.worker = null; cleanup(); vi.unstubAllGlobals(); });
it('explains the optional engine and reports clipboard failure with a next step', async () => {
  const writeText = vi.fn(async () => { throw new Error('clipboard unavailable'); });
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  expect(screen.getByText(COPY.absent)).toBeTruthy();
  expect(screen.queryByText(COPY.command)).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.copy })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.showSetup }));
  expect(screen.getByText(COPY.setup)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.copy }));
  expect(await screen.findByText(COPY.copyFailed)).toBeTruthy();
  expect(writeText).toHaveBeenCalledExactlyOnceWith(COPY.command);
  fireEvent.click(screen.getByRole('button', { name: COPY.showSetup }));
  expect(screen.queryByText(COPY.command)).toBeNull();
});

it('opens complete setup directly when Ask requests it', () => {
  const view = render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} setupRequest={0} />);
  view.rerender(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} setupRequest={1} />);
  expect(screen.getByText(COPY.setup)).toBeTruthy();
  expect(screen.getByText(COPY.prerequisites)).toBeTruthy();
  expect(screen.getByText(COPY.command)).toBeTruthy();
  expect(screen.getByText(COPY.doctorCommand)).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.copyDoctor })).toBeTruthy();
});

it('never calls an interrupted transport connected or working', () => {
  absent.phase = 'interrupted';
  render(<GeneralImageConnectionStatus active={false} working onConnected={vi.fn()} />);
  expect(screen.getByText(COPY.interrupted)).toBeTruthy();
  expect(screen.queryByText(COPY.connected)).toBeNull();
  expect(screen.queryByText(COPY.working)).toBeNull();
});
it('distinguishes a reachable engine with no model from an unreachable one', () => {
  absent.phase = 'connected'; absent.worker = { ...candidateFixtureStatus, providerReady: false };
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  expect(screen.getByText(COPY.modelMissing)).toBeTruthy();
  expect(screen.getByText(COPY.providerSetup)).toBeTruthy();
  expect(screen.queryByText(COPY.connected)).toBeNull();
  expect(screen.queryByText(COPY.checking)).toBeNull();
});
