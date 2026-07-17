export type HostedAccessKind = 'free' | 'paid';

export interface HostedAccessGrant {
  granted: true;
  access: HostedAccessKind;
  leaseId: string;
  expiresAt: string;
  activeFreeSeats: number;
  freeSeatLimit: number;
  heartbeatIntervalSeconds: number;
  requestId: string;
}

export interface HostedCapacityResponse {
  granted: false;
  reason: 'free_capacity_reached';
  checkoutRequired: true;
  activeFreeSeats: number;
  freeSeatLimit: number;
  heartbeatIntervalSeconds: number;
  requestId: string;
}

export interface HostedAccessDenialResponse {
  granted: false;
  reason: string;
  checkoutRequired: boolean;
  activeFreeSeats: number;
  freeSeatLimit: number;
  heartbeatIntervalSeconds: number;
  requestId: string;
}

export interface HostedReleaseResponse {
  released: true;
  requestId: string;
}

export interface HostedRedirectResponse {
  url: string;
  requestId: string;
}

export interface HostedAccountDeletionResponse {
  deleted: true;
  deletionRequestId: string;
  requestId: string;
}

export interface HostedApiErrorDetails {
  deleted?: boolean;
  portalRequired?: boolean;
  retryable?: boolean;
  stage?: string;
}

export interface HostedApiErrorBody {
  error: {
    code: string;
    details?: HostedApiErrorDetails;
    message: string;
  };
  requestId?: string;
}

export class HostedApiError extends Error {
  readonly code: string;
  readonly details: HostedApiErrorDetails;
  readonly requestId: string | null;
  readonly status: number;

  constructor(options: {
    code: string;
    details?: HostedApiErrorDetails;
    message: string;
    requestId?: string | null;
    status: number;
  }) {
    super(options.message);
    this.name = 'HostedApiError';
    this.code = options.code;
    this.details = options.details ?? {};
    this.requestId = options.requestId ?? null;
    this.status = options.status;
  }
}
