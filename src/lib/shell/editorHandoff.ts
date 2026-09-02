import { getLayerChildren, type Document } from '@/model/Document';
import type { Viewport } from '@/model/EditorValueTypes';
import { activeLayerOf } from '@/model/Layer';
import type { HistoryState } from '@/state/history';
import type { DocumentSaveDestination } from '@/lib/document/documentTabs';

import { documentStatusCopyText } from '@/lib/document/documentStats';
import { historySummaryPayload } from '@/lib/history/historySummary';
import { activeLayerStatusCopyText } from '@/lib/layer/layerMeta';
import { layerStackSummaryPayload } from '@/lib/layer/layerStackSummary';
import { navigatorViewCopyPayload } from './navigator';
import { selectionStatusCopyText } from '@/lib/selection/selectionHud';
import { workspaceSummaryPayload, type WorkspaceSummaryInput } from './workspaceSummary';

export interface EditorHandoffPayloadInput {
  canvasSize: {
    height: number;
    width: number;
  };
  dirty: boolean;
  document: Document | null;
  history: HistoryState;
  savedProjectName: string | null;
  savedProjectDestination?: DocumentSaveDestination | null;
  viewport: Viewport;
  workspace: WorkspaceSummaryInput;
}

export interface EditorHandoffPayload {
  sectionCount: number;
  successMessage: string;
  text: string;
}

interface EditorHandoffSection {
  name: string;
  text: string;
}

export interface EditorHandoffLauncherMeta {
  ariaLabel: string;
  tooltip: string;
}

export interface EditorHandoffFallbackMeta {
  description: string;
  statsLabel: string;
}

const HANDOFF_FILENAME_FALLBACK = 'gimpshop-editor';

function filenameSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function editorHandoffLauncherMeta(hasDocument: boolean): EditorHandoffLauncherMeta {
  if (!hasDocument) {
    return {
      ariaLabel: 'Copy editor handoff pack with current workspace state',
      tooltip: 'Copy editor handoff pack with current workspace state',
    };
  }

  return {
    ariaLabel: 'Copy editor handoff pack',
    tooltip: 'Copy workspace, document, Navigator, layer, selection, and history context',
  };
}

export function editorHandoffDownloadFilename(documentName?: string | null): string {
  const slug = documentName ? filenameSlug(documentName) : '';

  return (slug || HANDOFF_FILENAME_FALLBACK) + '-handoff.txt';
}

export function editorHandoffFallbackMeta(text: string): EditorHandoffFallbackMeta {
  const trimmed = text.trim();
  const lineCount = trimmed.length > 0 ? trimmed.split(/\r?\n/).length : 0;
  const characterCount = text.length;

  return {
    description: 'Clipboard access was blocked. The generated handoff pack is shown below so it can still be selected and copied manually.',
    statsLabel:
      lineCount.toString() +
      ' ' +
      (lineCount === 1 ? 'line' : 'lines') +
      ' · ' +
      characterCount.toString() +
      ' ' +
      (characterCount === 1 ? 'character' : 'characters'),
  };
}

function section(title: string, body: string): string {
  return title + '\n' + body.trim();
}

export function editorHandoffPayload(input: EditorHandoffPayloadInput): EditorHandoffPayload {
  const sections: EditorHandoffSection[] = [
    { name: 'Workspace', text: workspaceSummaryPayload(input.workspace).text },
    {
      name: 'Document status',
      text: section(
        'Document status',
        documentStatusCopyText(input.document, input.dirty, input.savedProjectName, input.viewport.zoom, input.history, input.savedProjectDestination),
      ),
    },
  ];

  if (input.document) {
    const activeLayer = activeLayerOf(input.document);
    const activeLayerChildCount = activeLayer?.type === 'group'
      ? getLayerChildren(input.document, activeLayer.id).length
      : undefined;

    sections.push(
      {
        name: 'Navigator view',
        text: navigatorViewCopyPayload(
          input.document.width,
          input.document.height,
          input.canvasSize.width,
          input.canvasSize.height,
          input.viewport,
          { documentName: input.document.name },
        ).text,
      },
      { name: 'Layer stack', text: layerStackSummaryPayload(input.document).text },
      { name: 'Active layer', text: section('Active layer status', activeLayerStatusCopyText(activeLayer, activeLayerChildCount)) },
      { name: 'Selection', text: section('Selection status', selectionStatusCopyText(input.document.selection)) },
      { name: 'History', text: historySummaryPayload(input.history, { documentName: input.document.name }).text },
    );
  } else {
    sections.push(
      { name: 'Navigator view', text: section('Navigator view summary', 'No document open') },
      { name: 'Layer stack', text: section('Layer stack summary', 'No document open') },
      { name: 'Active layer', text: section('Active layer status', 'No active layer') },
      { name: 'Selection', text: section('Selection status', 'No active selection') },
      { name: 'History', text: historySummaryPayload(input.history).text },
    );
  }

  return {
    sectionCount: sections.length,
    successMessage: 'Copied editor handoff pack.',
    text: [
      'Editor handoff pack',
      'Sections: ' + sections.map((handoffSection) => handoffSection.name).join(', '),
      '',
      ...sections.map((handoffSection) => handoffSection.text),
    ].join('\n\n'),
  };
}
