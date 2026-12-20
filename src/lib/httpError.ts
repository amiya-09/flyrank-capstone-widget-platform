export interface ErrorDetail {
  field: string;
  message: string;
}

// An error that already knows which HTTP status and error code it should become.
// Services throw these; the error handler turns them into clean JSON responses.
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: ErrorDetail[],
  ) {
    super(message);
    this.name = 'HttpError';
  }
}
