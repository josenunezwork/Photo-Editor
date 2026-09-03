import { describe, expect, it, vi } from 'vitest';
import {
  admittedPacketPath,
  classifyVerdictFailure,
  createJudgeRequest,
  main,
  parseEvidencePacket,
  parseVerdict,
  type GeminiWorkJudgeDependencies,
} from './gemini-work-judge';

const packet = JSON.stringify({
  objective: 'Verify the bounded reviewer.',
  implementationFacts: ['Added a closed command path.'],
  acceptanceCriteria: ['A verdict is returned.'],
  gates: ['Focused tests passed.'],
  knownLimitations: ['No live provider smoke was run.'],
  evidenceBoundaries: ['Only listed facts were reviewed.'],
});
const args = [
  '--live',
  '--allow-remote-content',
  '--max-provider-requests=1',
  '--packet=evidence.json',
];
const validResponse = {
  output: [
    {
      arguments: JSON.stringify({
        verdict: 'evidence-supported',
        rationale: 'The listed checks support the stated objective.',
        followUps: [],
      }),
      name: 'submit_codex_work_verdict',
      type: 'function_call',
    },
  ],
  output_text: '',
};

function deps(overrides: Partial<GeminiWorkJudgeDependencies> = {}) {
  const clear = vi.fn();
  const resolveApiKey = vi.fn(() => 'test-key');
  const createResponder = vi.fn(() => async () => validResponse);
  const disposeResponder = vi.fn();
  return {
    dependencies: {
      cwd: () => '/repo',
      createDeadline: vi.fn(() => ({
        clear,
        race: <T>(value: Promise<T>) => value,
        signal: new AbortController().signal,
      })),
      createResponder:
        createResponder as unknown as typeof import('../src/lib/automation/provider/geminiNodeTransport').geminiNodeResponder,
      disposeResponder:
        disposeResponder as unknown as typeof import('../src/lib/automation/provider/geminiNodeTransport').disposeGeminiNodeResponder,
      realpath: vi.fn(async (path: string) => path),
      readFile: vi.fn(async () => packet),
      resolveApiKey,
      stat: vi.fn(async () => ({ size: Buffer.byteLength(packet) })),
      ...overrides,
    } as GeminiWorkJudgeDependencies,
    spies: { clear, resolveApiKey, createResponder, disposeResponder },
  };
}

describe('Gemini work judge', () => {
  it('rejects malformed CLI and escaped paths before reading packets or credentials', async () => {
    for (const value of [
      [],
      [...args, '--live'],
      [
        '--live',
        '--allow-remote-content',
        '--max-provider-requests=1',
        '--packet=/tmp/a.json',
      ],
      [
        '--live',
        '--allow-remote-content',
        '--max-provider-requests=1',
        '--packet=../a.json',
      ],
      [
        '--live',
        '--allow-remote-content',
        '--max-provider-requests=1',
        '--packet=e.json',
        'extra',
      ],
    ]) {
      const { dependencies, spies } = deps();
      const out: string[] = [];
      expect(
        await main(
          value,
          { GEMINI_API_KEY: 'must-not-leak' },
          (line) => out.push(line),
          dependencies,
        ),
      ).toBe(1);
      expect(out).toEqual([
        '{"stage":"cli","status":"evaluation-unavailable"}',
      ]);
      expect(spies.resolveApiKey).not.toHaveBeenCalled();
    }
    expect(admittedPacketPath(args, '/repo')).toBe('/repo/evidence.json');
  });

  it('rejects unknown shapes and prohibited packet content', () => {
    expect(parseEvidencePacket('{"objective":"x"}')).toBeNull();
    expect(
      parseEvidencePacket(
        packet.replace(
          'Added a closed command path.',
          'Authorization: secret-value',
        ),
      ),
    ).toBeNull();
    expect(
      parseEvidencePacket(
        packet.replace(
          'Added a closed command path.',
          'diff --git a/file b/file',
        ),
      ),
    ).toBeNull();
    expect(
      parseEvidencePacket(
        packet.replace(
          'Added a closed command path.',
          'https://example.invalid',
        ),
      ),
    ).toBeNull();
    expect(
      parseEvidencePacket(
        packet.replace(
          'Added a closed command path.',
          'provider request id abc',
        ),
      ),
    ).toBeNull();
  });

  it('allows bounded Photo Editor evidence language without admitting encoded image payloads', () => {
    expect(
      parseEvidencePacket(
        packet.replace(
          'Added a closed command path.',
          'No pixels, RGBA values, or raw image bytes were sent.',
        ),
      ),
    ).not.toBeNull();
    expect(
      parseEvidencePacket(
        packet.replace(
          'Added a closed command path.',
          'base64 payload omitted',
        ),
      ),
    ).toBeNull();
  });

  it('accepts exactly one locally valid tool verdict and discards incidental provider prose', () => {
    expect(parseVerdict(validResponse)).toEqual({
      verdict: 'evidence-supported',
      rationale: 'The listed checks support the stated objective.',
      followUps: [],
    });
    expect(
      parseVerdict({
        ...validResponse,
        output_text:
          'Here is the verdict from provider-request-id /private/path.',
      }),
    ).toEqual(parseVerdict(validResponse));
    expect(
      classifyVerdictFailure({
        ...validResponse,
        output_text: 'incidental prose',
      }),
    ).toBeNull();
    expect(
      parseVerdict({
        ...validResponse,
        output: [
          {
            ...validResponse.output[0],
            arguments: JSON.stringify({
              verdict: 'evidence-supported',
              rationale:
                'The packet states that no pixels or image bytes were sent.',
              followUps: [],
            }),
          },
        ],
      }),
    ).toMatchObject({ verdict: 'evidence-supported' });
  });

  it('classifies zero, multiple, and wrong calls without reflecting provider data', () => {
    expect(
      classifyVerdictFailure({
        output: [],
        output_text: 'provider id: leaked-value',
      }),
    ).toBe('missing-call');
    expect(
      classifyVerdictFailure({
        output: [...validResponse.output, validResponse.output[0]],
        output_text: 'secret=/private/path',
      }),
    ).toBe('multiple-calls');
    expect(
      classifyVerdictFailure({
        output: [
          { arguments: '{}', name: 'other_tool', type: 'function_call' },
        ],
        output_text: 'https://provider.invalid/request-id',
      }),
    ).toBe('wrong-call');
    const diagnostic = classifyVerdictFailure({
      output: [{ arguments: '{}', name: 'other_tool', type: 'function_call' }],
      output_text: 'credential=not-for-output /private/path',
    });
    expect(JSON.stringify(diagnostic)).not.toContain('credential');
    expect(JSON.stringify(diagnostic)).not.toContain('private');
  });

  it('rejects malformed and contradictory verdict arguments with closed classifications', () => {
    const call = validResponse.output[0];
    expect(
      classifyVerdictFailure({
        output: [{ ...call, arguments: '{' }],
        output_text: '',
      }),
    ).toBe('malformed-arguments');
    expect(
      classifyVerdictFailure({
        output: [
          {
            ...call,
            arguments: JSON.stringify({
              verdict: 'evidence-supported',
              rationale: 'x',
              followUps: [],
              extra: 'no',
            }),
          },
        ],
        output_text: '',
      }),
    ).toBe('malformed-arguments');
    expect(
      classifyVerdictFailure({
        output: [
          {
            ...call,
            arguments: JSON.stringify({
              verdict: 'evidence-supported',
              rationale: 'x',
              followUps: ['Do more.'],
            }),
          },
        ],
        output_text: '',
      }),
    ).toBe('contradictory-arguments');
    expect(
      classifyVerdictFailure({
        output: [
          {
            ...call,
            arguments: JSON.stringify({
              verdict: 'evidence-incomplete',
              rationale: 'x',
              followUps: [],
            }),
          },
        ],
        output_text: '',
      }),
    ).toBe('contradictory-arguments');
    expect(
      classifyVerdictFailure({
        output: [
          {
            ...call,
            arguments: JSON.stringify({
              verdict: 'evidence-incomplete',
              rationale: 'x'.repeat(501),
              followUps: ['Check the gate.'],
            }),
          },
        ],
        output_text: '',
      }),
    ).toBe('malformed-arguments');
    expect(
      parseVerdict({
        output: [
          {
            ...call,
            arguments: JSON.stringify({
              verdict: 'evidence-incomplete',
              rationale: 'x',
              followUps: [],
            }),
          },
        ],
        output_text: '',
      }),
    ).toBeNull();
  });

  it('sends one bounded, secret-free GenerateContent request and disposes the responder', async () => {
    const responder = vi.fn(
      async (_request: ReturnType<typeof createJudgeRequest>) => validResponse,
    );
    const { dependencies, spies } = deps({
      createResponder: vi.fn(
        () => responder,
      ) as unknown as typeof import('../src/lib/automation/provider/geminiNodeTransport').geminiNodeResponder,
    });
    const out: string[] = [];
    expect(
      await main(
        args,
        { GEMINI_API_KEY: 'real-secret' },
        (line) => out.push(line),
        dependencies,
      ),
    ).toBe(0);
    const request = responder.mock.calls[0][0];
    expect(request).toMatchObject({
      model: 'gemini-3.6-flash',
      max_output_tokens: 4096,
      parallel_tool_calls: false,
      store: false,
      tool_choice: 'required',
    });
    expect(request.tools).toHaveLength(1);
    expect(request.tools[0].name).toBe('submit_codex_work_verdict');
    expect(request.instructions).toContain(
      'For evidence-supported, followUps must be an empty array.',
    );
    expect(request.instructions).toContain(
      'For evidence-incomplete, followUps must contain one to three concrete items.',
    );
    expect(JSON.stringify(request)).not.toContain('real-secret');
    expect(spies.disposeResponder).toHaveBeenCalledWith(responder);
    expect(out).toHaveLength(1);
  });

  it('prints only the validated verdict when a response includes incidental provider prose', async () => {
    const responseWithProse = {
      ...validResponse,
      output_text: 'A raw provider response must never reach this CLI output.',
    };
    const { dependencies } = deps({
      createResponder: vi.fn(
        () => async () => responseWithProse,
      ) as unknown as typeof import('../src/lib/automation/provider/geminiNodeTransport').geminiNodeResponder,
    });
    const out: string[] = [];
    expect(await main(args, {}, (line) => out.push(line), dependencies)).toBe(
      0,
    );
    expect(out).toEqual([
      '{"verdict":"evidence-supported","rationale":"The listed checks support the stated objective.","followUps":[]}',
    ]);
    expect(out.join()).not.toContain('raw provider');
  });

  it('maps malformed replies to verdict and transport errors to provider without exposing raw failures', async () => {
    const malformed = deps({
      createResponder: vi.fn(() => async () => ({
        output: [],
        output_text: '',
      })) as unknown as typeof import('../src/lib/automation/provider/geminiNodeTransport').geminiNodeResponder,
    });
    const malformedOut: string[] = [];
    expect(
      await main(
        args,
        {},
        (line) => malformedOut.push(line),
        malformed.dependencies,
      ),
    ).toBe(1);
    expect(malformedOut).toEqual([
      '{"stage":"verdict","status":"evaluation-unavailable"}',
    ]);
    expect(malformed.spies.disposeResponder).toHaveBeenCalledTimes(1);
    const provider = deps({
      createResponder: vi.fn(() => async () => {
        throw new Error('HTTP 500 body: credential=do-not-expose');
      }) as unknown as typeof import('../src/lib/automation/provider/geminiNodeTransport').geminiNodeResponder,
    });
    const providerOut: string[] = [];
    expect(
      await main(
        args,
        {},
        (line) => providerOut.push(line),
        provider.dependencies,
      ),
    ).toBe(1);
    expect(providerOut).toEqual([
      '{"stage":"provider","status":"evaluation-unavailable"}',
    ]);
    expect(providerOut.join()).not.toContain('500');
    expect(provider.spies.disposeResponder).toHaveBeenCalledTimes(1);
  });

  it('reports missing credentials as a closed credential stage before responder creation', async () => {
    const { dependencies, spies } = deps({ resolveApiKey: vi.fn(() => '') });
    const out: string[] = [];
    expect(await main(args, {}, (line) => out.push(line), dependencies)).toBe(
      1,
    );
    expect(out).toEqual([
      '{"stage":"credential","status":"evaluation-unavailable"}',
    ]);
    expect(spies.createResponder).not.toHaveBeenCalled();
  });

  it('rejects a packet symlink that resolves outside the repository before credentials', async () => {
    const { dependencies, spies } = deps({
      realpath: vi.fn(async () => '/outside/evidence.json'),
    });
    const out: string[] = [];
    expect(await main(args, {}, (line) => out.push(line), dependencies)).toBe(
      1,
    );
    expect(out).toEqual([
      '{"stage":"packet","status":"evaluation-unavailable"}',
    ]);
    expect(spies.resolveApiKey).not.toHaveBeenCalled();
  });

  it('bounds packet bytes before reading or credentials', async () => {
    const { dependencies, spies } = deps({
      stat: vi.fn(async () => ({ size: 16_385 })),
    });
    const out: string[] = [];
    expect(await main(args, {}, (line) => out.push(line), dependencies)).toBe(
      1,
    );
    expect(out).toEqual([
      '{"stage":"packet","status":"evaluation-unavailable"}',
    ]);
    expect(spies.resolveApiKey).not.toHaveBeenCalled();
  });

  it('keeps the request closed and bound to the explicit evidence packet', () => {
    const parsed = parseEvidencePacket(packet);
    expect(parsed).not.toBeNull();
    const request = createJudgeRequest(parsed!);
    expect(request.input).toHaveLength(1);
    expect(request.tools).toHaveLength(1);
    expect(request.instructions).toContain('exactly once');
  });
});
