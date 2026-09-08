export const PROJECT_CLEANUP_COPY = {
  label: 'Project cleanup',
  pending: (count: number) => count === 1
    ? 'The project was deleted. Its saved series drafts still need cleanup on this device.'
    : 'The projects were deleted. Their saved series drafts still need cleanup on this device.',
  unreadable: 'A saved project cleanup record needs attention on this device.',
  retry: 'Retry Cleanup',
  retrying: 'Retrying Cleanup…',
  retryFailed: 'Cleanup is still pending. Try again when device storage is available.',
  deleteFailed: 'Could not delete the project. Try again.',
  pendingCloudDelete: 'Finish deleting the pending cloud copy before removing this local project.',
} as const;
