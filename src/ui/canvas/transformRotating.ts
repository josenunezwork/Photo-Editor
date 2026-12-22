import { create } from 'zustand';

/** Whether a Free Transform rotate drag is under way, so the status bar can describe the turn and not the idle handles. */
export const useTransformRotating = create<{ rotating: boolean }>(() => ({ rotating: false }));
