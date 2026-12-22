/** Process exit codes. `StateUnknown` means the Core may have changed: read back before retrying. */
export enum ExitCode {
  Ok = 0,
  Failed = 1,
  Usage = 2,
  StateUnknown = 3,
}

/** An error with a stable machine-readable code and the exit code it maps to. */
export class CliError extends Error {
  constructor(readonly code: string, message: string, readonly exitCode: ExitCode = ExitCode.Failed) {
    super(message);
    this.name = 'CliError';
  }
}

/** Wrong flags, arguments, configuration or input files. Always raised before connecting. */
export class UsageError extends CliError {
  constructor(message: string, code = 'usage') {
    super(code, message, ExitCode.Usage);
    this.name = 'UsageError';
  }
}

/** The Core is reachable but the request cannot be carried out; nothing was written. */
export class PreconditionError extends CliError {
  constructor(code: string, message: string) {
    super(code, message, ExitCode.Failed);
    this.name = 'PreconditionError';
  }
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function codeOf(error: unknown): string {
  return error instanceof CliError ? error.code : 'unexpected';
}
