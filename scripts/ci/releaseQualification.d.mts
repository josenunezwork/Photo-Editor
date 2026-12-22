export function releaseQualification(input: {
  runs: readonly {
    id: number;
    event: string;
    status: string | null;
    conclusion: string | null;
    head_sha: string;
    created_at: string;
    run_started_at?: string;
    html_url: string;
    head_repository?: { full_name?: string } | null;
  }[];
  sha: string;
  repository: string;
}): { decision: 'proven' | 'run-full' | 'blocked'; reason: string };
