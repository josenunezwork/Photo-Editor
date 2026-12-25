export class LayeredExportPreflightRefusal extends Error {
  constructor(message: string, readonly notificationTone: 'refused' | 'error' | null = 'refused') {
    super(message);
  }
}
