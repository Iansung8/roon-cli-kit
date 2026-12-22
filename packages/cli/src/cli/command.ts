import { OptionSpec, OptionValues, ParsedArgs, PositionalSpec } from './args';
import { Context } from './context';

/** offline: works on local files. read: reads from the Core. write: changes the library or the Core. control: playback. */
export type Access = 'offline' | 'read' | 'write' | 'control';

/**
 * How far a command was checked against a live Core (see docs/protocol-and-sdk.md): L0 offline tests only,
 * L1 ran read-only, L2 wrote and read back.
 */
export type Verified = 'L0' | 'L1' | 'L2';

export type Example = { run: string; note: string };

export type CommandSpec<O extends Record<string, OptionSpec> = Record<string, OptionSpec>> = {
  path: string;
  summary: string;
  /** What a user has to know beyond the summary: rules, side effects, how to undo it. One paragraph per entry. */
  details?: readonly string[];
  access: Access;
  verified: Verified;
  positionals: readonly PositionalSpec[];
  options: O;
  /** The command line without "roon-cli", when it cannot be derived from the arguments and options. */
  usage?: string;
  /** Complete command lines without "roon-cli"; a test parses each of them. */
  examples: readonly Example[];
  /** What --json prints, in Markdown. Write commands print execution records and leave this out. */
  returns?: string;
};

export type Command = CommandSpec & { run(ctx: Context, args: ParsedArgs): Promise<void> };

/** Every write command takes this. */
export const DRY_RUN = {
  'dry-run': { type: 'flag', description: 'Show what would change without changing it' },
} as const satisfies Record<string, OptionSpec>;

/** Tie a handler to the option types of its specification. */
export function command<const O extends Record<string, OptionSpec>>(
  spec: CommandSpec<O>, run: (ctx: Context, options: OptionValues<O>, positionals: string[]) => Promise<void> | void,
): Command {
  return { ...spec, run: async (ctx, args) => { await run(ctx, args.options as OptionValues<O>, args.positionals.map(String)); } };
}
