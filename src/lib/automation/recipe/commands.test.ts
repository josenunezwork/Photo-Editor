import { describe, expect, it } from 'vitest';

import { automationCommandExample, parseAutomationCommand, parseAutomationCommandJson } from './commands';
import { createAiTreatmentPlanArtifact } from '@/lib/automation/project/aiTreatmentPlan';
import { AUTOMATION_AGENT_COMMAND_EXAMPLES } from './agentCommandSchema';
import { automationCreativeBriefExample } from './briefs';

describe('automation agent commands', () => {
  it('accepts only a serialized, fingerprinted AI treatment artifact command', () => {
    const artifact = createAiTreatmentPlanArtifact({
      createdAt: '2026-07-27T12:00:00.000Z', goal: 'Apply treatment.', modelLabel: 'Test', providerLabel: 'Test',
      projectId: 'project-1', projectUpdatedAt: 1,
      recipeSnapshot: { description: 'Apply treatment.', id: 'treatment', loop: 'product-cleanup', name: 'Treatment', tags: ['test'], steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } }] },
      selectedProjectRefIds: ['document-1'], toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 2, tool: 'gimpshop.apply_recipe' }],
    });
    const parsed = parseAutomationCommand({ command: 'run-ai-treatment-artifact', payload: { artifact: JSON.stringify(artifact) } });
    expect(parsed).toMatchObject({ command: { command: 'run-ai-treatment-artifact', artifact }, errors: [] });
    expect(parseAutomationCommand({ command: 'run-ai-treatment-artifact', payload: { artifact: JSON.stringify({ ...artifact, goal: 'tampered' }) } }).command).toBeNull();
    expect(parseAutomationCommand({ command: 'run-ai-treatment-artifact', payload: { artifact } }).command).toBeNull();
  });

  it('parses visible inbox run commands with variables', () => {
    const parsed = parseAutomationCommandJson(automationCommandExample());

    expect(parsed.errors).toEqual([]);
    expect(parsed.command).toMatchObject({
      command: 'run-recipe-json',
      variables: { headline: 'Agent proof' },
    });
    expect(parsed.command?.command === 'run-recipe-json' ? JSON.parse(parsed.command.json).id : '').toBe('agent-command-proof');
  });

  it('parses every published visible fallback example', () => {
    for (const example of AUTOMATION_AGENT_COMMAND_EXAMPLES) {
      const parsed = parseAutomationCommandJson(JSON.stringify(example.command));

      expect(parsed.errors).toEqual([]);
      expect(parsed.command?.command).toBe(example.command.command);
    }
  });

  it('parses variant queue commands with named jobs', () => {
    const parsed = parseAutomationCommandJson(JSON.stringify({
      command: 'run-recipe-json-variants',
      payload: {
        json: { id: 'variants', name: 'Variants', description: 'Variants', loop: 'social-variants', tags: ['x'], steps: [{ type: 'fit-to-window' }] },
        jobs: [
          { name: 'Blue', variables: { headline: 'Blue' } },
          { headline: 'Red', enabled: true },
        ],
      },
    }));

    expect(parsed.errors).toEqual([]);
    expect(parsed.command).toMatchObject({
      command: 'run-recipe-json-variants',
      jobs: [
        { name: 'Blue', variables: { headline: 'Blue' } },
        { variables: { enabled: true, headline: 'Red' } },
      ],
    });
  });

  it('parses saved project batch commands with a serializable recipe and variables', () => {
    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'run-project-batch',
      payload: {
        projectId: 'project-summer-campaign',
        recipe: {
          id: 'project-batch-proof',
          name: 'Project Batch Proof',
          description: 'Apply a proof note to a saved project.',
          loop: 'proofing-handoff',
          tags: ['agent'],
          steps: [{ type: 'operator-note', note: 'Review {{client}}.' }],
        },
        variables: { client: 'Northstar' },
      },
    }))).toEqual({
      command: {
        command: 'run-project-batch',
        projectId: 'project-summer-campaign',
        recipe: JSON.stringify({
          id: 'project-batch-proof',
          name: 'Project Batch Proof',
          description: 'Apply a proof note to a saved project.',
          loop: 'proofing-handoff',
          tags: ['agent'],
          steps: [{ type: 'operator-note', note: 'Review {{client}}.' }],
        }),
        variables: { client: 'Northstar' },
      },
      errors: [],
    });

    expect(parseAutomationCommand({ command: 'run-project-batch', payload: { recipe: {} } })).toEqual({
      command: null,
      errors: ['run-project-batch requires payload.projectId.'],
    });
  });

  it('preserves an optional project-batch idempotency key for durable enqueue retries', () => {
    const parsed = parseAutomationCommand({
      command: 'run-project-batch',
      payload: { idempotencyKey: 'retry-identity-123', projectId: 'project-1', recipe: { id: 'recipe', name: 'Recipe', description: 'Test', loop: 'proofing-handoff', tags: [], steps: [{ type: 'fit-to-window' }] } },
    });
    expect(parsed.errors).toEqual([]);
    expect(parsed.command).toMatchObject({ command: 'run-project-batch', idempotencyKey: 'retry-identity-123' });
  });

  it('refuses a recipe run whose photo choice, words or retry key it would not read', () => {
    const recipe = { id: 'sale', name: 'Sale', description: 'Sale', loop: 'social-variants', tags: [], steps: [{ type: 'fit-to-window' }] };
    const variables = { headline: 'New' };
    const refused = (value: unknown) => { const parsed = parseAutomationCommand(value); expect(parsed.command).toBeNull(); return parsed.errors.join(' '); };

    expect(refused({ command: 'run-project-batch', payload: { projectId: 'p', recipe, documentIds: ['photo-3'] } })).toContain('run-project-selection');
    expect(refused({ command: 'run-project-batch', payload: { projectId: 'p', recipe, idempotencyKey: 20261228 } })).toContain('idempotencyKey');
    expect(refused({ command: 'run-project-batch', payload: { projectId: 'p', recipe }, variables })).toContain('variables must be inside payload');
    expect(refused({ command: 'run-recipe-json', payload: recipe, variables })).toContain('variables must be inside payload');
    expect(refused({ command: 'run-recipe-by-id', payload: { id: 'sale' }, variables })).toContain('variables must be inside payload');
    expect(refused({ command: 'run-recipe-json-variants', payload: { json: recipe, jobs: [{ variables, headline: 'New' }] } })).toContain('jobs[0].headline');

    // Read today, so still accepted: words beside a bare id, a request id, and an absent optional field.
    expect(parseAutomationCommand({ command: 'run-recipe-by-id', id: 'request-1', payload: 'sale', variables }).command).toMatchObject({ variables });
    expect(parseAutomationCommand({ command: 'run-project-batch', payload: { projectId: 'p', recipe, idempotencyKey: undefined } }).errors).toEqual([]);
  });

  it('parses read-only and by-id commands for every agent transport', () => {
    expect(parseAutomationCommand({ command: 'get-status' })).toEqual({
      command: { command: 'get-status' },
      errors: [],
    });
    expect(parseAutomationCommand({ command: 'get-openai-edit-status' })).toEqual({
      command: { command: 'get-openai-edit-status' },
      errors: [],
    });
    expect(parseAutomationCommand({ command: 'list-task-packs' })).toEqual({
      command: { command: 'list-task-packs' },
      errors: [],
    });
    expect(parseAutomationCommand({
      command: 'list-editor-commands',
      payload: {
        group: 'View',
        includeDisabled: false,
        limit: 24.4,
        query: 'guides',
      },
    })).toEqual({
      command: {
        command: 'list-editor-commands',
        request: {
          group: 'View',
          includeDisabled: false,
          limit: 24,
          query: 'guides',
        },
      },
      errors: [],
    });
    expect(parseAutomationCommand({
      command: 'preview-editor-command',
      payload: { id: 'editor.view.show-guides' },
    })).toEqual({
      command: {
        command: 'preview-editor-command',
        request: { id: 'editor.view.show-guides' },
      },
      errors: [],
    });
    expect(parseAutomationCommand({
      command: 'run-editor-command',
      payload: {
        allowUi: true,
        confirmed: true,
        id: 'editor.file.export-as',
      },
    })).toEqual({
      command: {
        command: 'run-editor-command',
        request: {
          allowUi: true,
          confirmed: true,
          id: 'editor.file.export-as',
        },
      },
      errors: [],
    });
    expect(parseAutomationCommand({ command: 'get-creative-brief-example' })).toEqual({
      command: { command: 'get-creative-brief-example' },
      errors: [],
    });
    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'get-task-pack-command',
      payload: { id: 'social-launch-variant-pack' },
    }))).toEqual({
      command: { command: 'get-task-pack-command', id: 'social-launch-variant-pack' },
      errors: [],
    });
    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'run-task-pack-by-id',
      payload: 'thumbnail-ab-test-pack',
    }))).toEqual({
      command: { command: 'run-task-pack-by-id', id: 'thumbnail-ab-test-pack' },
      errors: [],
    });
    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'run-recipe-by-id',
      payload: { id: 'social-pack-starter', variables: { headline: 'Launch' } },
    }))).toEqual({
      command: { command: 'run-recipe-by-id', id: 'social-pack-starter', variables: { headline: 'Launch' } },
      errors: [],
    });
    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'run-recipe-variants-by-id',
      payload: {
        id: 'social-pack-starter',
        jobs: [{ name: 'A', variables: { headline: 'Launch A' } }],
      },
    }))).toEqual({
      command: {
        command: 'run-recipe-variants-by-id',
        id: 'social-pack-starter',
        jobs: [{ name: 'A', variables: { headline: 'Launch A' } }],
      },
      errors: [],
    });
  });

  it('rejects malformed editor command discovery and execution requests', () => {
    expect(parseAutomationCommand({
      command: 'list-editor-commands',
      payload: { includeDisabled: 'yes', limit: 0 },
    })).toEqual({
      command: null,
      errors: [
        'list-editor-commands payload.includeDisabled must be a boolean.',
        'list-editor-commands payload.limit must be between 1 and 500.',
      ],
    });
    expect(parseAutomationCommand({
      command: 'preview-editor-command',
      payload: {},
    })).toEqual({
      command: null,
      errors: ['preview-editor-command requires an editor command id string or payload.id.'],
    });
    expect(parseAutomationCommand({
      command: 'run-editor-command',
      payload: { allowUi: 'yes', confirmed: 1, id: 'editor.view.show-guides' },
    })).toEqual({
      command: null,
      errors: [
        'run-editor-command payload.allowUi must be a boolean.',
        'run-editor-command payload.confirmed must be a boolean.',
      ],
    });
  });

  it('parses creative brief planning commands', () => {
    const brief = automationCreativeBriefExample();

    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'plan-creative-brief',
      payload: brief,
    }))).toEqual({
      command: { command: 'plan-creative-brief', brief },
      errors: [],
    });

    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'plan-creative-brief',
      payload: { brief },
    }))).toEqual({
      command: { command: 'plan-creative-brief', brief },
      errors: [],
    });
  });

  it('parses OpenAI AI edit commands without accepting secrets', () => {
    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'run-openai-edit',
      payload: 'Add a clean product proof treatment and export a web preview.',
    }))).toEqual({
      command: {
        command: 'run-openai-edit',
        includeImageContext: true,
        instruction: 'Add a clean product proof treatment and export a web preview.',
      },
      errors: [],
    });

    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'run-openai-edit',
      payload: {
        document: { width: 640.2, height: 480.8, name: 'AI bootstrap', dpi: 144 },
        includeImageContext: false,
        instruction: 'Create social launch copy with editable text.',
        maxRounds: 20,
        model: 'gpt-5-mini',
      },
    }))).toEqual({
      command: {
        command: 'run-openai-edit',
        document: { dpi: 144, height: 481, name: 'AI bootstrap', width: 640 },
        includeImageContext: false,
        instruction: 'Create social launch copy with editable text.',
        maxRounds: 8,
        model: 'gpt-5-mini',
      },
      errors: [],
    });

    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'run-openai-edit',
      payload: { apiKey: 'not-accepted' },
    }))).toMatchObject({
      command: null,
      errors: [
        'run-openai-edit must not include API keys or bearer tokens; browser commands never accept provider credentials. Use the external Node CLI handoff for provider-backed work.',
        'run-openai-edit requires a non-empty instruction.',
      ],
    });

    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'run-openai-edit',
      payload: {
        apiKey: 'sk-live-secret-1234567890',
        instruction: 'Denoise the supplied source image.',
      },
    }))).toMatchObject({
      command: null,
      errors: ['run-openai-edit must not include API keys or bearer tokens; browser commands never accept provider credentials. Use the external Node CLI handoff for provider-backed work.'],
    });

    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'run-openai-edit',
      payload: {
        document: { width: 0, height: 480 },
        instruction: 'Try to bootstrap a bad canvas.',
      },
    })).errors).toEqual(['payload.document.width must be a positive number.']);

    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'run-openai-edit',
      payload: {
        instruction: 'Denoise the supplied source image.',
        sourceImage: {
          dataUrl: 'data:image/png;base64,c291cmNl',
          mode: 'open',
          name: 'source.png',
        },
      },
    }))).toEqual({
      command: {
        command: 'run-openai-edit',
        includeImageContext: true,
        instruction: 'Denoise the supplied source image.',
        sourceImage: {
          dataUrl: 'data:image/png;base64,c291cmNl',
          mode: 'open',
          name: 'source.png',
        },
      },
      errors: [],
    });

    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'run-openai-mock-edit',
      payload: {
        document: { width: 1080, height: 1080, name: 'Mock AI canvas' },
        includeImageContext: true,
        instruction: 'Remove haze from this foggy product photo.',
        maxRounds: 4,
      },
    }))).toEqual({
      command: {
        command: 'run-openai-mock-edit',
        document: { height: 1080, name: 'Mock AI canvas', width: 1080 },
        includeImageContext: true,
        instruction: 'Remove haze from this foggy product photo.',
        maxRounds: 4,
      },
      errors: [],
    });

    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'run-openai-mock-edit',
      payload: {
        apiKey: 'sk-live-secret-1234567890',
        instruction: 'Denoise the supplied source image.',
      },
    }))).toMatchObject({
      command: null,
      errors: ['run-openai-mock-edit must not include API keys or bearer tokens; browser commands never accept provider credentials. Use the external Node CLI handoff for provider-backed work.'],
    });

    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'run-openai-mock-edit',
      payload: {
        GEMINI_API_KEY: 'not-accepted',
        instruction: 'Denoise the supplied source image.',
      },
    }))).toMatchObject({
      command: null,
      errors: ['run-openai-mock-edit must not include API keys or bearer tokens; browser commands never accept provider credentials. Use the external Node CLI handoff for provider-backed work.'],
    });
  });

  it('parses blank document bootstrap commands', () => {
    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'create-blank-document',
      payload: { width: 1080.4, height: 720.2, name: 'Agent canvas', dpi: 144 },
    }))).toEqual({
      command: {
        command: 'create-blank-document',
        document: { dpi: 144, height: 720, name: 'Agent canvas', width: 1080 },
      },
      errors: [],
    });
  });

  it('parses image data URL bootstrap commands', () => {
    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'open-image-data-url',
      payload: {
        dataUrl: 'data:image/jpeg;base64,aW1hZ2U=',
        mode: 'place',
        name: 'catalog-source.jpg',
      },
    }))).toEqual({
      command: {
        command: 'open-image-data-url',
        image: {
          dataUrl: 'data:image/jpeg;base64,aW1hZ2U=',
          mode: 'place',
          name: 'catalog-source.jpg',
        },
      },
      errors: [],
    });

    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'open-image-data-url',
      payload: {
        dataUrl: 'data:text/plain;base64,bm9wZQ==',
        mode: 'bad',
      },
    })).errors).toEqual([
      'payload.dataUrl must be a PNG, JPEG, or WebP data URL.',
      'payload.mode must be "open" or "place" when provided.',
    ]);
  });

  it('parses compound create-and-run recipe commands', () => {
    const recipe = { id: 'compound', name: 'Compound', description: 'Compound run', loop: 'proofing-handoff', tags: ['agent'], steps: [{ type: 'fit-to-window' }] };

    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'create-and-run-recipe-json',
      payload: {
        document: { width: 1200, height: 630, name: 'Launch proof' },
        json: recipe,
        variables: { headline: 'Launch' },
      },
    }))).toEqual({
      command: {
        command: 'create-and-run-recipe-json',
        document: { height: 630, name: 'Launch proof', width: 1200 },
        json: JSON.stringify(recipe),
        variables: { headline: 'Launch' },
      },
      errors: [],
    });

    expect(parseAutomationCommandJson(JSON.stringify({
      command: 'create-and-run-recipe-json-variants',
      payload: {
        document: { width: 1080, height: 1080 },
        json: recipe,
        jobs: [{ name: 'A', variables: { headline: 'A' } }],
      },
    }))).toEqual({
      command: {
        command: 'create-and-run-recipe-json-variants',
        document: { height: 1080, width: 1080 },
        jobs: [{ name: 'A', variables: { headline: 'A' } }],
        json: JSON.stringify(recipe),
      },
      errors: [],
    });
  });

  // The Library project group was window-API-only until the command manifest
  // gave it DOM-event and visible-fallback transports.
  it('parses the durable Library project commands from either payload form', () => {
    expect(parseAutomationCommand({ command: 'list-projects' })).toEqual({
      command: { command: 'list-projects' },
      errors: [],
    });
    expect(parseAutomationCommand({ command: 'create-project', payload: 'Autumn shoot' })).toEqual({
      command: { command: 'create-project', name: 'Autumn shoot' },
      errors: [],
    });
    expect(parseAutomationCommand({ command: 'create-project', payload: { name: '  Autumn shoot  ' } })).toEqual({
      command: { command: 'create-project', name: 'Autumn shoot' },
      errors: [],
    });
    expect(parseAutomationCommand({ command: 'get-project-analytics', payload: 'project-1' })).toEqual({
      command: { command: 'get-project-analytics', projectId: 'project-1' },
      errors: [],
    });
    expect(parseAutomationCommand({ command: 'get-project-analytics', payload: { projectId: 'project-1' } })).toEqual({
      command: { command: 'get-project-analytics', projectId: 'project-1' },
      errors: [],
    });
    expect(parseAutomationCommand({
      command: 'update-project-metadata',
      payload: { projectId: 'project-1', notes: 'Delivered', colorTag: 'blue' },
    })).toEqual({
      command: { command: 'update-project-metadata', colorTag: 'blue', notes: 'Delivered', projectId: 'project-1' },
      errors: [],
    });
    // An explicit null clears the color tag and must survive the parser.
    expect(parseAutomationCommand({
      command: 'update-project-metadata',
      payload: { projectId: 'project-1', colorTag: null },
    })).toEqual({
      command: { command: 'update-project-metadata', colorTag: null, projectId: 'project-1' },
      errors: [],
    });
  });

  it('fails closed on malformed Library project commands', () => {
    expect(parseAutomationCommand({ command: 'create-project', payload: '   ' }).errors).toEqual([
      'create-project requires a project name string or payload.name.',
    ]);
    expect(parseAutomationCommand({ command: 'get-project-analytics', payload: {} }).errors).toEqual([
      'get-project-analytics requires a project id string or payload.projectId.',
    ]);
    expect(parseAutomationCommand({ command: 'update-project-metadata', payload: 'project-1' }).errors).toEqual([
      'update-project-metadata requires a payload object with projectId.',
    ]);
    expect(parseAutomationCommand({
      command: 'update-project-metadata',
      payload: { projectId: 'project-1' },
    }).errors).toEqual([
      'update-project-metadata requires payload.notes or payload.colorTag.',
    ]);
    expect(parseAutomationCommand({
      command: 'update-project-metadata',
      payload: { projectId: 'project-1', colorTag: 7, notes: 9 },
    }).errors).toEqual([
      'update-project-metadata payload.colorTag must be a color tag string or null.',
      'update-project-metadata payload.notes must be a string.',
      'update-project-metadata requires payload.notes or payload.colorTag.',
    ]);
  });

  it('reports unsupported or malformed commands clearly', () => {
    expect(parseAutomationCommandJson('{nope').errors.length).toBeGreaterThan(0);
    expect(parseAutomationCommandJson(JSON.stringify({ command: 'delete-everything' })).errors).toEqual(['Unsupported agent command: delete-everything']);
    expect(parseAutomationCommandJson(JSON.stringify({ command: 'run-recipe-by-id', payload: { variables: { bad: [] } } })).errors).toEqual([
      'run-recipe-by-id requires a recipe id string or payload.id.',
      'variables.bad must be a string, number, or boolean.',
    ]);
    expect(parseAutomationCommandJson(JSON.stringify({ command: 'run-recipe-json', payload: { variables: { bad: [] } } })).errors).toEqual([
      'run-recipe-json requires payload.json or payload as recipe JSON.',
      'variables.bad must be a string, number, or boolean.',
    ]);
    expect(parseAutomationCommandJson(JSON.stringify({ command: 'create-blank-document', payload: { width: 0, height: 200, name: 12 } })).errors).toEqual([
      'payload.width must be a positive number.',
      'payload.name must be a string.',
    ]);
    expect(parseAutomationCommandJson(JSON.stringify({ command: 'create-and-run-recipe-json', payload: { document: { height: 200 }, variables: { bad: [] } } })).errors).toEqual([
      'payload.document.width must be a positive number.',
      'create-and-run-recipe-json requires payload.json.',
      'payload.variables.bad must be a string, number, or boolean.',
    ]);
    expect(parseAutomationCommandJson(JSON.stringify({ command: 'run-task-pack-by-id', payload: {} })).errors).toEqual([
      'run-task-pack-by-id requires a task pack id string or payload.id.',
    ]);
    expect(parseAutomationCommandJson(JSON.stringify({ command: 'plan-creative-brief', payload: { title: '' } })).errors).toEqual([
      'title must be a non-empty string.',
    ]);
  });
});


it('parses the on-device project measurement read on the closed project-id contract', () => {
  expect(parseAutomationCommand({ command: 'get-project-photo-measurements', payload: { projectId: 'project-1' } })).toEqual({
    command: { command: 'get-project-photo-measurements', projectId: 'project-1' }, errors: [],
  });
  expect(parseAutomationCommand({ command: 'get-project-photo-measurements', payload: {} }).command).toBeNull();
});
