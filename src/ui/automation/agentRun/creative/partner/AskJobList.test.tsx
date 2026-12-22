// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { askStarterModelKey } from '@/ui/canvas/agent/partner/askStarterThumbnails';
import type { CreativePartnerCanvasSessionV1, CreativePartnerStarterThumbnailsJobV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { AskExperience } from './AskExperience';
import { AskJobList, type AskJobListHandle } from './AskJobList';
import type { AskJobRow } from './askJobRows';
import { ASK_JOB_LIST_COPY, ASK_JOB_LOOKS, ASK_JOBS_SET } from './askJobListCopy';
import { useAskStarterThumbnails } from './host/useAskStarterThumbnails';

afterEach(() => {
  cleanup();
  rememberProjectPhotoSelection('set-jobs-proj', []);
  act(() => {
    useEditorStore.getState().setDocument(null);
    useLibraryStore.setState({ projects: [], hubProjectId: null });
  });
});

const thumbnails = { plainUrl: 'blob:plain', looks: { enhance: 'blob:enhance', 'make the background pure white': 'blob:white', noir: 'blob:noir' } };
const rowButton = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });
const rowNames = () => [...document.querySelectorAll('button[data-ask-job-row]')].map(row => row.querySelector('span.truncate')!.textContent);

describe('AskJobList', () => {
  it('shows six rows on the photo, the first a before/after split of it, and no intro paragraph', () => {
    render(<AskJobList text="" open engine="on" thumbnails={thumbnails} onPick={() => {}} onClose={() => {}} />);
    expect(rowNames()).toEqual(['Clean up', 'White background', 'Remove something…', 'Blur background', 'Add a shadow', 'Styles']);
    const hero = document.querySelector('button[data-ask-job-hero="true"]')!;
    expect(hero.getAttribute('data-ask-job-row')).toBe('clean-up');
    expect(hero.className).toContain('h-[104px]');
    // Below 820 px of height (1280×720) the first row is an ordinary 52 px row, so the thread keeps Ask's last reply in view.
    expect(hero.className).toContain('[@media(max-height:820px)]:h-[52px]');
    expect(hero.querySelector('span.truncate')!.className).toContain('text-[15px] font-medium leading-5 [@media(max-height:820px)]:text-[13px]');
    const split = hero.querySelector('[data-ask-job-split="ready"]')!;
    expect(split.className).toContain('h-24 w-36');
    expect(split.className).toContain('[@media(max-height:820px)]:size-11');
    expect(split.querySelector('[data-ask-job-before]')!.getAttribute('src')).toBe('blob:plain');
    const after = split.querySelector('[data-ask-job-after]')!;
    expect(after.getAttribute('src')).toBe('blob:enhance');
    expect(after.className).toContain('[clip-path:inset(0_0_0_50%)]');
    const rows = [...document.querySelectorAll('button[data-ask-job-row]')].slice(1);
    for (const row of rows) expect(row.className).toContain('h-[52px]');
    // Each row draws its own job on the photo; an engine job shows the photo as it is.
    expect(document.querySelector('[data-ask-job-row="white-background"] img')!.getAttribute('src')).toBe('blob:white');
    expect(document.querySelector('[data-ask-job-row="shadow"] img')!.getAttribute('src')).toBe('blob:plain');
    expect(document.querySelector('p')).toBeNull();
  });

  it('brings the rows in one after another when it opens, and moves nothing while typing filters it', () => {
    const real = HTMLElement.prototype.animate;
    const animate = vi.fn(function animate(this: HTMLElement, _frames: Keyframe[], _options: KeyframeAnimationOptions) { return { cancel: vi.fn() }; });
    HTMLElement.prototype.animate = animate as unknown as typeof HTMLElement.prototype.animate;
    const list = (text: string, open = true) => <AskJobList text={text} open={open} engine="on" thumbnails={thumbnails} onPick={() => {}} onClose={() => {}} />;
    try {
      const shown = render(list(''));
      expect(animate.mock.contexts.map(row => row.getAttribute('data-ask-job-row'))).toEqual([...document.querySelectorAll('[data-ask-job-row]')].map(row => row.getAttribute('data-ask-job-row')));
      expect(animate.mock.calls.map(([, options]) => options.delay)).toEqual([0, 40, 80, 120, 160, 200]);
      animate.mockClear();
      shown.rerender(list('white'));
      shown.rerender(list(''));
      expect(animate).not.toHaveBeenCalled();
      shown.rerender(list('', false));
      shown.rerender(list(''));
      expect(animate).toHaveBeenCalledTimes(6);
    } finally { HTMLElement.prototype.animate = real; }
  });

  it('fades a row’s own picture in over the plain photo', () => {
    render(<AskJobList text="" open engine="on" thumbnails={thumbnails} onPick={() => {}} onClose={() => {}} />);
    const pictures = [...document.querySelectorAll('[data-ask-job-row="white-background"] img')];
    expect(pictures.map(image => image.getAttribute('src'))).toEqual(['blob:white', 'blob:plain']);
    expect(pictures[0]!.className).toContain('animate-fade-in motion-reduce:animate-none');
    expect(pictures[1]!.className).not.toContain('animate-');
    cleanup();
    const seeThrough = { ...thumbnails, looks: { ...thumbnails.looks, 'make the background pure white': 'data:image/png;base64,AA' } };
    render(<AskJobList text="" open engine="on" thumbnails={seeThrough} onPick={() => {}} onClose={() => {}} />);
    expect(document.querySelectorAll('[data-ask-job-row="white-background"] img')).toHaveLength(1);
  });

  it('picks once on Enter, once on a click, and moves between rows with the arrow keys', () => {
    const onPick = vi.fn<(job: AskJobRow) => void>();
    const onExitUp = vi.fn();
    const handle = createRef<AskJobListHandle>();
    render(<AskJobList text="" open engine="on" handleRef={handle} onPick={onPick} onExitUp={onExitUp} onClose={() => {}} />);
    act(() => { expect(handle.current!.focusFirst()).toBe(true); });
    expect(document.activeElement).toBe(rowButton('Clean up'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(onExitUp).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rowButton('White background'));
    const enter = fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    // Default prevented: the browser will not also fire a click for the same press.
    expect(enter).toBe(false);
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0]![0]).toMatchObject({ id: 'white-background', action: 'send', text: 'make the background pure white' });
    fireEvent.click(rowButton('Add a shadow'));
    expect(onPick).toHaveBeenCalledTimes(2);
    expect(onPick.mock.calls[1]![0]).toMatchObject({ id: 'shadow', action: 'send' });
  });

  it('tags engine jobs while the engine is off and hands the host an open-setup pick, never a send', () => {
    const onPick = vi.fn<(job: AskJobRow) => void>();
    const mounted = render(<AskJobList text="" open engine="off" onPick={onPick} onClose={() => {}} />);
    expect(document.querySelectorAll('[data-ask-job-tag="engine"]')).toHaveLength(2);
    expect(rowButton('Remove something…').textContent).toContain(ASK_JOB_LIST_COPY.needsEngine);
    fireEvent.click(rowButton('Remove something…'));
    expect(onPick.mock.calls[0]![0].action).toBe('open-setup');
    mounted.rerender(<AskJobList text="" open engine="on" onPick={onPick} onClose={() => {}} />);
    expect(document.querySelectorAll('[data-ask-job-tag="engine"]')).toHaveLength(0);
    expect(document.querySelector('[data-ask-job-row="remove"] [data-ask-starter-paid]')!.textContent).toBe(ASK_JOB_LIST_COPY.paid);
  });

  it('filters as words are typed and is gone when nothing fits or it is closed', () => {
    const mounted = render(<AskJobList text="whi" open engine="on" onPick={() => {}} onClose={() => {}} />);
    expect(rowNames()[0]).toBe('White background');
    expect(document.querySelector('[data-ask-job-hero]')).toBeNull();
    mounted.rerender(<AskJobList text="add a red SALE sticker" open engine="on" onPick={() => {}} onClose={() => {}} />);
    expect(mounted.container.firstChild).toBeNull();
    mounted.rerender(<AskJobList text="" open={false} engine="on" onPick={() => {}} onClose={() => {}} />);
    expect(mounted.container.firstChild).toBeNull();
  });

  it('previews a row on hover and focus only where the photo can show it, and Escape closes', () => {
    const onPreview = vi.fn<(job: AskJobRow | null) => void>();
    const onClose = vi.fn();
    render(<AskJobList text="" open engine="on" onPick={() => {}} onPreview={onPreview} onClose={onClose} />);
    fireEvent.pointerEnter(rowButton('Clean up'), { pointerType: 'mouse' });
    expect(onPreview).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'clean-up' }));
    fireEvent.pointerLeave(rowButton('Clean up'));
    expect(onPreview).toHaveBeenLastCalledWith(null);
    onPreview.mockClear();
    fireEvent.pointerEnter(rowButton('Add a shadow'), { pointerType: 'mouse' });
    fireEvent.focus(rowButton('White background'));
    expect(onPreview).not.toHaveBeenCalled();
    fireEvent.keyDown(rowButton('Clean up'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('opens the mood looks in place as one filmstrip; arrows move along it and Enter drafts a look', () => {
    const onPick = vi.fn<(job: AskJobRow) => void>();
    const onLooksOpenChange = vi.fn();
    const handle = createRef<AskJobListHandle>();
    render(<AskJobList text="" open engine="on" handleRef={handle} thumbnails={thumbnails} onPick={onPick} onLooksOpenChange={onLooksOpenChange} onClose={() => {}} />);
    expect(document.querySelector('[data-ask-looks-strip]')).toBeNull();
    const looks = rowButton('Styles');
    expect(looks.getAttribute('aria-expanded')).toBe('false');
    act(() => { looks.focus(); });
    fireEvent.keyDown(looks, { key: 'Enter' });
    expect(onPick).not.toHaveBeenCalled();
    expect(looks.getAttribute('aria-expanded')).toBe('true');
    expect(onLooksOpenChange).toHaveBeenLastCalledWith(true);
    const tiles = [...document.querySelectorAll<HTMLButtonElement>('[data-ask-looks-strip] button')];
    expect(tiles).toHaveLength(ASK_JOB_LOOKS.length);
    expect(tiles[0]!.className).toContain('w-[72px]');
    // Opened from the keyboard, the strip takes focus; it is one tab stop.
    expect(document.activeElement).toBe(tiles[0]);
    expect(tiles.filter(tile => tile.tabIndex === 0)).toHaveLength(1);
    fireEvent.keyDown(tiles[0]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tiles[1]);
    fireEvent.keyDown(tiles[1]!, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0]![0]).toMatchObject({ id: ASK_JOB_LOOKS[1]!.id, action: 'send' });
    expect(document.querySelector('[data-ask-look-tile="noir"] img')!.getAttribute('src')).toBe('blob:noir');
    fireEvent.keyDown(tiles[1]!, { key: 'Escape' });
    expect(document.querySelector('[data-ask-looks-strip]')).toBeNull();
    expect(document.activeElement).toBe(rowButton('Styles'));
    expect(onLooksOpenChange).toHaveBeenLastCalledWith(false);
  });

  it('keeps the order it opened with when the photo is read a moment later, dropping only a job that would do nothing', () => {
    const list = (fit: { photoId: string; hide: string[]; first: string[]; last: string[] }, open = true) =>
      <AskJobList text="" open={open} engine="on" fit={fit} onPick={() => {}} onClose={() => {}} />;
    const read = { photoId: 'a', hide: ['blur-background'], first: ['white-background'], last: [] };
    const mounted = render(list({ photoId: 'a', hide: [], first: [], last: [] }));
    expect(rowNames()).toEqual(['Clean up', 'White background', 'Remove something…', 'Blur background', 'Add a shadow', 'Styles']);
    mounted.rerender(list(read));
    expect(rowNames()).toEqual(['Clean up', 'White background', 'Remove something…', 'Add a shadow', 'Brighter', 'Styles']);
    // Opened again, the list starts from what is known about the photo.
    mounted.rerender(list(read, false));
    mounted.rerender(list(read));
    expect(rowNames()).toEqual(['White background', 'Clean up', 'Remove something…', 'Add a shadow', 'Brighter', 'Styles']);
  });

  it('takes the photo’s own order when it arrives, but never while the pointer or focus is on the list', () => {
    const usual = ['Clean up', 'White background', 'Remove something…', 'Blur background', 'Add a shadow', 'Styles'];
    const fitted = ['White background', 'Clean up', 'Remove something…', 'Add a shadow', 'Brighter', 'Styles'];
    const fit = { photoId: 'a', hide: ['blur-background'], first: ['white-background'], last: [] };
    const list = (value: typeof fit | null, text = '') => <AskJobList text={text} open engine="on" fit={value} onPick={() => {}} onClose={() => {}} />;
    const group = () => document.querySelector('[data-ask-job-list]')!;
    const mounted = render(list(null));
    fireEvent.pointerEnter(group());
    mounted.rerender(list(fit));
    expect(rowNames()).toEqual(usual);
    act(() => { rowButton('Clean up').focus(); });
    fireEvent.pointerLeave(group());
    expect(rowNames()).toEqual(usual);
    act(() => { rowButton('Clean up').blur(); });
    expect(rowNames()).toEqual(fitted);
    // Typing filters the catalogue and clearing the box brings back the same order.
    mounted.rerender(list(fit, 'blur'));
    expect(rowNames()).toEqual(['Blur background']);
    mounted.rerender(list(fit));
    expect(rowNames()).toEqual(fitted);
    // Another photo shows its own order even under the pointer.
    fireEvent.pointerEnter(group());
    mounted.rerender(list({ photoId: 'b', hide: [], first: [], last: [] }));
    expect(rowNames()).toEqual(usual);
  });

  it('in project mode shows the set jobs, each with a strip of the first three photos', () => {
    render(<AskJobList text="" open engine="off" jobs="set" setPhotos={['blob:a', 'blob:b', 'blob:c', 'blob:d']} onPick={() => {}} onClose={() => {}} />);
    expect(rowNames()).toEqual(['Make these consistent', 'White background', 'Even out the lighting', 'Sharper']);
    for (const row of document.querySelectorAll('button[data-ask-job-row]')) {
      expect([...row.querySelectorAll('[data-ask-job-thumb="set"] img')].map(image => image.getAttribute('src'))).toEqual(['blob:a', 'blob:b', 'blob:c']);
    }
    expect(document.querySelector('[data-ask-job-thumb="set"] img')!.className).toContain('w-5');
  });

  it('with one photo draws it as a square and offers no Make these consistent', () => {
    render(<AskJobList text="" open engine="off" jobs="set" setPhotos={['blob:a']} setSize={1} onPick={() => {}} onClose={() => {}} />);
    expect(rowNames()).toEqual(['White background', 'Even out the lighting', 'Sharper']);
    for (const image of document.querySelectorAll('[data-ask-job-thumb="set"] img')) {
      expect(image.className).toContain('w-11');
      expect(image.className).not.toContain('w-5');
    }
  });
});

describe('starter thumbnails for the job list', () => {
  it('renders Clean up, one look and the two background jobs, then every look once the filmstrip opens', () => {
    act(() => { useEditorStore.getState().setDocument(createBlankDocument(20, 20)); });
    const jobs: CreativePartnerStarterThumbnailsJobV1[] = [];
    const session = {
      peekStarterThumbnailKey: () => askStarterModelKey(useEditorStore.getState().document!),
      renderStarterThumbnails: (job: CreativePartnerStarterThumbnailsJobV1) => { jobs.push(job); return Promise.resolve(); },
    } as unknown as CreativePartnerCanvasSessionV1;
    const hook = renderHook(() => useAskStarterThumbnails({ active: true, startersVisible: true, area: false, subjectBackgroundEligible: true,
      measuredEnhance: null, session, jobRows: true }));
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.starters.map(starter => starter.text)).toEqual(['enhance', ASK_JOB_LOOKS[0]!.text]);
    expect(jobs[0]!.subjectStarters!.map(starter => starter.text)).toEqual(['make the background pure white', 'Blur the background']);
    act(() => { hook.result.current.onMoreMoodsOpenChange(true); });
    expect(jobs.at(-1)!.starters.map(starter => starter.text)).toEqual(['enhance', ...ASK_JOB_LOOKS.map(job => job.text)]);
  });
});

describe('AskExperience set job list', () => {
  const unboundView = () => {
    const base = creativeAssignmentViewFixtureV1({ source: null, sourceStatus: 'unavailable', inputContext: null, brief: null });
    return {
      ...base,
      actions: {
        ...base.actions,
        submit: { enabled: false, reason: 'needs-source' as const },
        steer: { enabled: false, reason: 'needs-source' as const },
      },
    };
  };

  const makeProject = () => {
    const thumb = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    return {
      id: 'set-jobs-proj',
      name: 'Catalogue',
      createdAt: 1,
      updatedAt: 1,
      documents: [1, 2, 3, 4].map(n => ({
        id: `p-${n}`,
        title: `Photo ${n}`,
        width: 4000,
        height: 3000,
        layerCount: 1,
        thumbnail: thumb,
        addedAt: 1,
        source: { kind: 'snapshot' as const, tileDocumentId: `tile-${n}` },
      })),
    };
  };

  it('shows the four set suggestions and Ideas button when project photos are selected, and submits picks on click', () => {
    const project = makeProject();
    act(() => {
      useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
      rememberProjectPhotoSelection(project.id, ['p-1', 'p-2', 'p-3']);
    });
    const onInput = vi.fn();
    const onMakeConsistent = vi.fn();
    render(
      <AskExperience
        view={unboundView()}
        draft={{ text: '', context: null }}
        onDraftChange={vi.fn()}
        onInput={onInput}
        onKeep={vi.fn()}
        onMakeConsistent={onMakeConsistent}
        canAdmitProjectSet
        presentation="column"
        activeBody="conversation"
        onBodyChange={vi.fn()}
        onShowEditorPanels={vi.fn()}
        onRequestReview={vi.fn()}
      />,
    );
    expect(document.querySelector('[data-ask-job-list="set"]')).not.toBeNull();
    expect(document.querySelector('[data-ask-composer-ideas]')).not.toBeNull();
    expect(rowNames()).toEqual(ASK_JOBS_SET.map(job => job.name));
    expect(document.querySelectorAll('[data-ask-job-row="set-white-background"] [data-ask-job-thumb="set"] img')).toHaveLength(3);

    fireEvent.click(rowButton('White background'));
    expect(onInput).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: ASK_JOBS_SET[1]!.text, context: null }));

    fireEvent.click(rowButton('Make these consistent'));
    expect(onMakeConsistent).not.toHaveBeenCalled();
    expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'submit', text: ASK_JOBS_SET[0]!.text, context: null }));
  });

  it('says in the box how many photos a project request covers: all of them, or the selected ones', () => {
    const project = makeProject();
    act(() => {
      useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
      rememberProjectPhotoSelection(project.id, []);
    });
    const experience = () => <AskExperience view={unboundView()} draft={{ text: '', context: null }} onDraftChange={vi.fn()} onInput={vi.fn()}
      onKeep={vi.fn()} canAdmitProjectSet presentation="column" activeBody="conversation" onBodyChange={vi.fn()}
      onShowEditorPanels={vi.fn()} onRequestReview={vi.fn()} />;
    const mounted = render(experience());
    const box = () => document.querySelector<HTMLTextAreaElement>('[data-ask-composer="true"]')!;
    expect(box().placeholder).toBe('Describe a change for all 4 photos');
    act(() => { rememberProjectPhotoSelection(project.id, ['p-1', 'p-3', 'p-4']); });
    mounted.rerender(experience());
    expect(box().placeholder).toBe('Describe a change for the 3 selected photos');
  });

  it('keeps the set job list closed on a whole project until Ideas is clicked, and routes Make these consistent to onMakeConsistent', () => {
    const project = makeProject();
    act(() => {
      useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
      rememberProjectPhotoSelection(project.id, []);
    });
    const onInput = vi.fn();
    const onDraftChange = vi.fn();
    const onMakeConsistent = vi.fn();
    const mounted = render(
      <AskExperience
        view={unboundView()}
        draft={{ text: '', context: null }}
        onDraftChange={onDraftChange}
        onInput={onInput}
        onKeep={vi.fn()}
        onMakeConsistent={onMakeConsistent}
        canAdmitProjectSet
        presentation="column"
        activeBody="conversation"
        onBodyChange={vi.fn()}
        onShowEditorPanels={vi.fn()}
        onRequestReview={vi.fn()}
      />,
    );
    expect(document.querySelector('[data-ask-job-list="set"]')).toBeNull();
    fireEvent.click(document.querySelector('[data-ask-composer-ideas]')!);
    expect(document.querySelector('[data-ask-job-list="set"]')).not.toBeNull();
    mounted.rerender(
      <AskExperience
        view={unboundView()}
        draft={{ text: 'consist', context: null }}
        onDraftChange={onDraftChange}
        onInput={onInput}
        onKeep={vi.fn()}
        onMakeConsistent={onMakeConsistent}
        canAdmitProjectSet
        presentation="column"
        activeBody="conversation"
        onBodyChange={vi.fn()}
        onShowEditorPanels={vi.fn()}
        onRequestReview={vi.fn()}
      />,
    );
    fireEvent.click(rowButton('Make these consistent'));
    expect(onMakeConsistent).toHaveBeenCalledTimes(1);
    expect(onDraftChange).toHaveBeenCalledExactlyOnceWith({ text: '', context: null });
    expect(onInput).not.toHaveBeenCalled();
  });
});
